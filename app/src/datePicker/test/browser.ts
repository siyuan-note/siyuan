import {execFile} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";

export const canRunBrowser = existsSync(require("electron"));
export const browserSources = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([key, path]) =>
    [key, transpileModule(readFileSync(path, "utf8"), {compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021}}).outputText]));

export const runBrowserCase = async (callback: (sources: Record<string, string>, css: string) => Promise<string>,
                                     sources: Record<string, string>, css = "", options: {width?: number; height?: number; show?: boolean;
    interact?: (window: import("electron").BrowserWindow) => Promise<string>} = {}) => {
    const width = options.width || 900;
    const height = options.height || 900;
    const show = options.show !== false;
    const temporary = mkdtempSync(join(tmpdir(), "siyuan-date-picker-"));
    const callbackSource = transpileModule(`(${callback.toString()})`, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText.trim().replace(/;$/, "");
    const expression = `const __name = value => value; ${callbackSource}(${JSON.stringify(sources)},${JSON.stringify(css)})`;
    const interaction = options.interact && transpileModule(`(${options.interact.toString()})`,
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText.trim().replace(/^"use strict";\s*/, "").replace(/;$/, "");
    try {
        const script = join(temporary, "run.cjs");
        writeFileSync(script, `const {app,BrowserWindow,screen}=require("electron"); const __name=value=>value;
app.setPath("userData",${JSON.stringify(join(temporary, "profile"))});app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,useContentSize:true,width:${width},height:${height},webPreferences:{contextIsolation:false,backgroundThrottling:${show}}});
try{win.setMenu(null);await win.loadURL("data:text/html,<html><body></body></html>");if(${show}){win.show();win.focus();}
win.setContentSize(${width},${height});
let viewport;
for(let attempt=0;attempt<50;attempt++){
viewport=await win.webContents.executeJavaScript("[innerWidth,innerHeight]");
if(viewport[0]===${width}&&viewport[1]===${height})break;
await new Promise(resolve=>setTimeout(resolve,20));
}
if(viewport[0]!==${width}||viewport[1]!==${height})throw Error("Unexpected browser viewport: "+JSON.stringify({expected:[${width},${height}],actual:viewport,content:win.getContentBounds(),display:screen.getDisplayMatching(win.getBounds())}));
win.webContents.debugger.attach("1.3");
await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
if(!await win.webContents.executeJavaScript("document.hasFocus()"))throw Error("Browser window must be focused");
const result=await win.webContents.executeJavaScript(${JSON.stringify(expression)});
console.log(${interaction ? `await (${interaction})(win)` : "result"});app.exit(0);}
catch(error){console.error(error);app.exit(1);}});`, "utf8");
        const env: NodeJS.ProcessEnv = {...process.env, XDG_CACHE_HOME: join(temporary, "cache"), XDG_CONFIG_HOME: join(temporary, "config"),
            XDG_DATA_HOME: join(temporary, "data")}; delete env.ELECTRON_RUN_AS_NODE;
        const flags = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ?
            ["--no-sandbox", "--disable-gpu", "--ozone-platform=headless", `--ozone-override-screen-size=${Math.max(1200, width)},${Math.max(1200, height)}`] : [];
        try {
            const {stdout} = await promisify(execFile)(require("electron"), [...flags, script], {env, timeout: 30000, windowsHide: true});
            return stdout;
        } catch (error) {
            const stderr = String((error as {stderr?: string}).stderr || error);
            const locations = Array.from(stderr.matchAll(/at <anonymous>:(\d+):(\d+)/g));
            const location = locations.at(-1);
            const line = location && expression.split("\n")[Number(location[1]) - 1];
            const context = line?.substring(Math.max(0, Number(location[2]) - 120), Number(location[2]) + 120);
            throw new Error(stderr + (context ? "\nBrowser source: " + context : ""), {cause: error});
        }
    } finally { rmSync(temporary, {recursive: true, force: true}); }
};
