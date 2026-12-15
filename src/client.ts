import metadata from "../package.json" with { type: "json" };

const userAgent = `anyuse-cli/${metadata.version}`;

export class APIError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public executionID?: string,
    public retryAfter?: string,
  ) {
    super(message);
  }
}

export class Client {
  private base: URL;
  constructor(
    base = process.env.ANYUSE_API_URL || "https://api.anyuse.app",
    private key = process.env.ANYUSE_API_KEY,
  ) {
    this.base = new URL(base);
    if (
      this.base.username ||
      this.base.password ||
      this.base.search ||
      this.base.hash
    )
      throw new Error(
        "API URL must not contain credentials, query, or fragment",
      );
    if (
      this.base.protocol !== "https:" &&
      !(
        this.base.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(this.base.hostname)
      )
    )
      throw new Error("Use HTTPS, except for a local development server");
  }
  async events(
    id: string,
    receive: (event: any) => void,
    signal = AbortSignal.timeout(3_600_000),
  ) {
    if (!this.key) throw new APIError("missing_key", "Set ANYUSE_API_KEY", 401);
    try {
      const response = await fetch(
        new URL(
          `/v1/executions/${encodeURIComponent(id)}/events`,
          this.base,
        ),
        {
          headers: {
            Authorization: `Bearer ${this.key}`,
            Accept: "text/event-stream",
            "User-Agent": userAgent,
          },
          signal,
          redirect: "error",
        },
      );
      if (!response.ok || !response.body)
        throw new APIError(
          "stream_unavailable",
          `HTTP ${response.status}; fetch execution for final result`,
          response.status,
        );
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          let boundary: number;
          while ((boundary = pending.indexOf("\n\n")) >= 0) {
            const frame = pending.slice(0, boundary);
            pending = pending.slice(boundary + 2);
            const data = frame
              .split("\n")
              .filter((line) => line.startsWith("data: "))
              .map((line) => line.slice(6))
              .join("\n");
            if (!data) continue;
            const event = JSON.parse(data);
            if (event.code)
              throw new APIError(
                event.code,
                `Fetch execution ${id}; do not resubmit`,
                409,
                id,
              );
            receive(event);
            if (event.type === "done") return;
          }
        }
        throw new APIError(
          "stream_interrupted",
          `Fetch execution ${id}; do not resubmit`,
          409,
          id,
        );
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
    } catch (error) {
      if (error instanceof APIError) {
        error.executionID ??= id;
        throw error;
      }
      throw new APIError(
        "stream_interrupted",
        `Stream interrupted. Fetch execution ${id}; do not resubmit.`,
        409,
        id,
      );
    }
  }

  async request<T = any>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      idempotencyKey?: string;
      public?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    if (!options.public && !this.key)
      throw new APIError(
        "missing_key",
        "Set ANYUSE_API_KEY before calling this command",
        401,
      );
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": userAgent,
    };
    if (this.key) headers.Authorization = `Bearer ${this.key}`;
    if (options.body !== undefined)
      headers["Content-Type"] = options.body instanceof Blob ? "application/octet-stream" : "application/json";
    if (options.idempotencyKey)
      headers["Idempotency-Key"] = options.idempotencyKey;
    const response = await fetch(new URL(path, this.base), {
      method: options.method || "GET",
      headers,
      body:
        options.body instanceof Blob ? options.body : options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(options.body instanceof Blob ? 90_000 : 20_000),
      redirect: "error",
    });
    if (response.status === 204) return undefined as T;
    const retryAfter = response.headers.get("Retry-After") ?? undefined;
    const data = await response.json().catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error;
      throw new APIError(
        response.ok ? "invalid_response" : "api_error",
        `HTTP ${response.status}; response is not valid JSON`,
        response.status,
        undefined,
        retryAfter,
      );
    });
    if (!response.ok)
      throw new APIError(
        typeof data?.error?.code === "string" ? data.error.code : "api_error",
        typeof data?.error?.message === "string" ? data.error.message : `HTTP ${response.status}`,
        response.status,
        typeof data?.execution_id === "string" ? data.execution_id : undefined,
        retryAfter,
      );
    return data as T;
  }
}

export async function waitForExecution(
  client: Client,
  id: string,
  timeoutSeconds: number,
) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  // After SSE exhausts the wait budget, allow exactly one bounded status read.
  const signal = AbortSignal.timeout(timeoutSeconds > 0 ? Math.ceil(timeoutSeconds * 1000) : 20_000);
  const timedOut = () => new APIError(
    "wait_timeout",
    `Waiting stopped. Resume with: anyuse jobs wait ${id}`,
    408,
    id,
  );
  for (;;) {
    const result = await client
      .request(`/v1/executions/${encodeURIComponent(id)}`, { signal })
      .catch((error: unknown) => {
        if (signal.aborted) throw timedOut();
        if (error instanceof APIError) {
          error.executionID ??= id;
          throw error;
        }
        throw new APIError(
          "execution_query_failed",
          `Query failed. Resume with: anyuse jobs wait ${id}`,
          503,
          id,
        );
      });
    if (signal.aborted || (timeoutSeconds > 0 && Date.now() >= deadline))
      throw timedOut();
    if (["succeeded", "failed", "canceled", "unknown"].includes(result.status)) return result;
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw timedOut();
    await new Promise((resolve) => setTimeout(resolve, Math.min(500, remaining)));
    if (Date.now() >= deadline) throw timedOut();
  }
}
