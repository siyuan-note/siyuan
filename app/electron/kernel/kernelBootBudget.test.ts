import {test} from "node:test";
import {
    PROGRESS_FAILURE_LIMIT, BOOT_PROGRESS_TIMEOUT_MS, LOCK_RETRY_DEADLINE_MS, VERSION_QUERY_ATTEMPTS,
    canRetryProgress, bootProgressTimedOut, canRetryVersion, lockRetryExpired,
} from "./kernelBootBudget";
const assert = require("node:assert/strict");

const timeoutError = () => {
    const error = new Error("local kernel request timed out");
    error.name = "LocalKernelRequestTimeoutError";
    return error;
};

test("certificate and network changes stay retryable until the failure budget is spent", () => {
    for (const message of ["net::ERR_CERT_DATABASE_CHANGED", "net::ERR_CERT_VERIFIER_CHANGED",
        "net::ERR_NETWORK_CHANGED"]) {
        assert.equal(canRetryProgress(new Error(message), 1), true);
    }
    assert.equal(canRetryProgress(timeoutError(), 1), true);
    // 第 PROGRESS_FAILURE_LIMIT 次失败不再重试。
    assert.equal(canRetryProgress(new Error("net::ERR_NETWORK_CHANGED"), PROGRESS_FAILURE_LIMIT - 1), true);
    assert.equal(canRetryProgress(new Error("net::ERR_NETWORK_CHANGED"), PROGRESS_FAILURE_LIMIT), false);
});

test("other errors are never retried", () => {
    for (const message of ["net::ERR_CONNECTION_REFUSED", "Unexpected end of JSON input", ""]) {
        assert.equal(canRetryProgress(new Error(message), 1), false);
    }
});

test("only connection refusals from an owned kernel can exceed the version retry count", () => {
    const refused = new Error("net::ERR_CONNECTION_REFUSED");
    const exhausted = VERSION_QUERY_ATTEMPTS + 1;
    assert.equal(canRetryVersion(refused, VERSION_QUERY_ATTEMPTS, false), true);
    assert.equal(canRetryVersion(refused, exhausted, false), false);
    assert.equal(canRetryVersion(refused, exhausted, true), true);
    assert.equal(canRetryVersion(new Error("net::ERR_CERT_AUTHORITY_INVALID"), exhausted, true), false);
});

test("boot measures inactivity from the last progress and lock waiting uses its deadline", () => {
    const lastProgressAt = 1000;
    assert.equal(bootProgressTimedOut(lastProgressAt + BOOT_PROGRESS_TIMEOUT_MS, lastProgressAt), false);
    assert.equal(bootProgressTimedOut(lastProgressAt + BOOT_PROGRESS_TIMEOUT_MS + 1, lastProgressAt), true);
    assert.equal(lockRetryExpired(100 - 1, 100), false);
    assert.equal(lockRetryExpired(100, 100), true);
    // 期限按当前时刻加上固定预算得出。
    assert.equal(lockRetryExpired(0 + LOCK_RETRY_DEADLINE_MS - 1, 0 + LOCK_RETRY_DEADLINE_MS), false);
    // 未设定期限时不触发。
    assert.equal(lockRetryExpired(1000, undefined), false);
});
