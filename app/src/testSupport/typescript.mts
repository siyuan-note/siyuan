import {API, type TranspileOptions} from "@typescript/native/sync";

export * from "@typescript/native/ast";
export {ModuleKind} from "@typescript/native/sync";

// 每个测试进程或检查脚本只启动一个编译器，单纯引用枚举时无需启动。
let compiler: API;
const getCompiler = () => {
    if (!compiler) {
        compiler = new API();
        process.prependOnceListener("exit", () => compiler.close());
    }
    return compiler;
};

export const transpileModule = (text: string, options?: TranspileOptions) =>
    getCompiler().transpileModule(text, options);

export const createSourceFile = (file: string, text: string) => {
    // 遍历和读取文本只使用本地语法树，无需在编译器进程中继续保留源文件。
    using retained = getCompiler().createSourceFile(file, text);
    return retained.sourceFile;
};
