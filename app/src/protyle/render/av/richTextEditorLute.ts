import {getAgentLute, getLuteInstance} from "../setLute";
import {applyLuteMarkdownSyntax} from "../luteMarkdownSyntax";
import {configureAVRichTextLute} from "./richTextValue";

export const configureAVRichTextEditorLute = (lute: Lute) => {
    configureAVRichTextLute(lute, true);
    applyLuteMarkdownSyntax(lute, window.siyuan.config.editor.markdown);
    return lute;
};

// 输入语法独立于存储解析器，关闭语法时仍可读取已有富文本。
export const createAVRichTextEditorLute = () => configureAVRichTextEditorLute(getAgentLute({
    emojiSite: "/emojis",
    // 独立记录详情可能先于文档编辑器打开，此时 Lute 共享的表情映射尚未初始化。
    emojis: getLuteInstance() ? {} : Object.fromEntries((window.siyuan.emojis?.[0]?.items || [])
        .map(item => [item.keywords, "/emojis/" + item.unicode])),
    headingAnchor: false,
    listStyle: false,
    paragraphBeginningSpace: true,
    sanitize: true,
}));
