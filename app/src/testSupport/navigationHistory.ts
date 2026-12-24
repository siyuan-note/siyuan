import {readFileSync} from "node:fs";
import {createSourceFile, isVariableStatement} from "./typescript.mjs";

// 只替换文档定位和滚动，保留真实的双栈调度逻辑，供各导航入口的测试共用。
export const navigationSource = () => {
    const source = createSourceFile("backForward.ts", readFileSync("src/util/backForward.ts", "utf8"));
    const mocked = ["readingPositions", "saveBackScroll", "focusHistoryBlock", "focusStack"];
    return source.statements.filter(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.every(item => !mocked.includes(item.name.getText(source))))
        .map(item => item.getText(source)).join("\n");
};
