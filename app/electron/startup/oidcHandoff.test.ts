import assert from "node:assert/strict";
import {test} from "node:test";
import {findDeepLink, isDesktopOIDCHandoff} from "../shared/builtinArgs";
import type {Workspace} from "../shared/types";
import {dispatchDesktopOIDCHandoff} from "./oidcHandoff";

test("desktop OIDC hands off only to the corresponding local login window", () => {
    const messages: {window: string; channel: string; link: string}[] = [];
    const window = (mode: "local" | "remote", port: string, current: string): Workspace => {
        const origin = "https://127.0.0.1:" + port;
        return {
            kernelTarget: {mode, origin, port, ownsKernel: mode === "local"},
            browserWindow: {
                isDestroyed: () => false,
                isMinimized: () => false,
                show: () => undefined,
                webContents: {
                    getURL: () => origin + current,
                    send: (channel: string, link: string) => messages.push({window: port, channel, link}),
                },
            },
        } as unknown as Workspace;
    };
    const link = "siyuan://oidc-login/6806/" + "a".repeat(43) + "/" + "b".repeat(43);
    assert.equal(isDesktopOIDCHandoff(link), true);
    assert.equal(findDeepLink([link, "siyuan://blocks/sample"]), "siyuan://blocks/sample");
    dispatchDesktopOIDCHandoff(link, [window("remote", "6806", "/check-auth")]);
    dispatchDesktopOIDCHandoff(link, [window("local", "6806", "/stage/build/app/")]);
    assert.deepEqual(messages, []);

    dispatchDesktopOIDCHandoff(link, [window("local", "6807", "/check-auth"), window("local", "6806", "/check-auth?v=1")]);
    assert.deepEqual(messages, [{window: "6806", channel: "siyuan-open-url", link}]);
});
