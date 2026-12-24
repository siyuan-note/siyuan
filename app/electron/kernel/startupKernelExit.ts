// 启动被取消时，内核可能还没有监听。只向本次子进程登记的端口请求正常退出，
// 不因请求返回就允许同一工作空间再次启动，也不强制终止可能正在写入或同步的内核。
import {readFileSync} from "node:fs";
import type {ChildProcess} from "node:child_process";
import type {KernelExitRequest, LogFunction} from "../shared/types";
import {errorMessage} from "../shared/errors";

const STARTUP_EXIT_TIMEOUT_MS = 30000;
const RETRY_INTERVAL_MS = 1000;

// 内核在监听成功后才写入 port.json。文件可能正在重写，此时等下一次检查。
const hasKernelPort = (file: string, pid: number, port: string): boolean => {
    try {
        return JSON.parse(readFileSync(file, "utf8"))?.[pid] === port;
    } catch {
        return false;
    }
};

const createStartupKernelExit = ({
    portFile, requestKernelExit, writeLog, now, scheduleTimer, cancelTimer, registered = hasKernelPort,
}: {
    portFile: string;
    requestKernelExit: KernelExitRequest;
    writeLog: LogFunction;
    now: () => number;
    scheduleTimer: (callback: () => void, ms: number) => unknown;
    cancelTimer: (timer: unknown) => void;
    registered?: typeof hasKernelPort;
}) => {
    const pending = new Map<string, () => void>();

    const request = (key: string, child: ChildProcess, port: string | number) => {
        const pid = child.pid;
        if (!pid || pending.has(key)) return;
        let deadline = now() + STARTUP_EXIT_TIMEOUT_MS;
        let controller = new AbortController();
        let timer: unknown;
        child.once("close", () => {
            pending.delete(key);
            controller.abort();
            cancelTimer(timer);
        });

        const send = async (signal: AbortSignal): Promise<void> => {
            if (signal.aborted) return;
            const remaining = deadline - now();
            if (remaining <= 0) {
                writeLog(`startup kernel exit not confirmed [pid=${pid}, port=${port}]`);
                controller.abort();
                return;
            }
            if (registered(portFile, pid, String(port))) {
                // 收到响应后交给正常退出流程。同步失败由下一次启动时的退出标记恢复逻辑处理。
                const requestTimer = scheduleTimer(() => controller.abort(), remaining);
                try {
                    const response = await requestKernelExit(port, {setCurrentWorkspace: false}, signal);
                    if (response) {
                        writeLog(`startup kernel exit requested [pid=${pid}, port=${port}]`);
                        return;
                    }
                } catch (error) {
                    writeLog("startup kernel exit failed: " + errorMessage(error));
                } finally {
                    cancelTimer(requestTimer);
                }
            }
            if (!signal.aborted) {
                timer = scheduleTimer(() => void send(signal), RETRY_INTERVAL_MS);
            }
        };
        // 只有用户再次打开这个工作空间时才续期，后台不无限轮询。
        pending.set(key, () => {
            deadline = now() + STARTUP_EXIT_TIMEOUT_MS;
            if (controller.signal.aborted) {
                controller = new AbortController();
                void send(controller.signal);
            }
        });
        void send(controller.signal);
    };

    return {request, pending: (key: string) => pending.has(key), resume: (key: string) => pending.get(key)?.()};
};

export {createStartupKernelExit, STARTUP_EXIT_TIMEOUT_MS};
