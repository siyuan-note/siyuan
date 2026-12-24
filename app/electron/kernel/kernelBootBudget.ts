// 内核启动期间的等待与重试上限。这些判定不含 I/O，调用方只按结果决定是否继续。
// 自行拉起的内核可能还在初始化，监听前的连接拒绝只受版本查询总时限约束。
const VERSION_READY_TIMEOUT_MS = 30000;
// 其他错误和外部开发内核保留原来的重试次数上限。
const VERSION_QUERY_ATTEMPTS = 14;
// 进度查询连续失败累计到该值即放弃，实际请求次数等于该值。
const PROGRESS_FAILURE_LIMIT = 15;
const BOOT_PROGRESS_TIMEOUT_MS = 300000;
const LOCK_RETRY_DEADLINE_MS = 90000;
// 前四次尽早探测，慢启动时保持固定间隔。
const versionRetryDelay = (failures: number): number => failures <= 4 ? failures * 100 : 600;
const PROGRESS_POLL_INTERVAL_MS = 100;
const PROGRESS_RETRY_INTERVAL_MS = 500;

// 证书与网络配置变化属于可恢复的瞬时错误，与本机请求超时一并有限重试。
const RETRYABLE_PROGRESS_ERRORS = new Set([
    "net::ERR_CERT_DATABASE_CHANGED",
    "net::ERR_CERT_VERIFIER_CHANGED",
    "net::ERR_NETWORK_CHANGED",
]);

// 本机请求超时的错误名：内核可能已监听端口，但本机请求既不会成功也不会失败，调用方据此单独提示。
const LOCAL_KERNEL_TIMEOUT_ERROR = "LocalKernelRequestTimeoutError";

const isLocalKernelRequestTimeout = (error: {name?: unknown} | null | undefined): boolean =>
    LOCAL_KERNEL_TIMEOUT_ERROR === error?.name;

const isConnectionRefused = (error: Error): boolean => error.message === "net::ERR_CONNECTION_REFUSED";

const canRetryVersion = (error: Error, attempts: number, ownsKernel: boolean): boolean =>
    attempts <= VERSION_QUERY_ATTEMPTS || (ownsKernel && isConnectionRefused(error));

// 连续失败达到上限后放弃；成功的响应会重置计数。
const canRetryProgress = (error: unknown, consecutiveFailures: number): boolean => {
    const message = (error as {message?: string} | null | undefined)?.message;
    if (!RETRYABLE_PROGRESS_ERRORS.has(message as string) && !isLocalKernelRequestTimeout(error as {name?: unknown})) {
        return false;
    }
    return consecutiveFailures < PROGRESS_FAILURE_LIMIT;
};

const bootProgressTimedOut = (now: number, lastProgressAt: number): boolean =>
    BOOT_PROGRESS_TIMEOUT_MS < now - lastProgressAt;

const lockRetryExpired = (now: number, deadline?: number): boolean => deadline !== undefined && now >= deadline;

export {
    VERSION_READY_TIMEOUT_MS,
    VERSION_QUERY_ATTEMPTS,
    PROGRESS_FAILURE_LIMIT,
    BOOT_PROGRESS_TIMEOUT_MS,
    LOCK_RETRY_DEADLINE_MS,
    versionRetryDelay,
    PROGRESS_POLL_INTERVAL_MS,
    PROGRESS_RETRY_INTERVAL_MS,
    LOCAL_KERNEL_TIMEOUT_ERROR,
    isLocalKernelRequestTimeout,
    isConnectionRefused,
    canRetryVersion,
    canRetryProgress,
    bootProgressTimedOut,
    lockRetryExpired,
};
