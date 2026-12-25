import { useEffect, useState } from "react";
import { materialAccess } from "@/lib/material-access";
import { useAccount } from "@/lib/account-context";

const sources = [
    ["原作", "xiaolongbao0709/ai-virtual-phone", "Float 的原始项目与小手机基础功能"],
    ["上游更新", "Siyuan-Deng/ai-virtual-phone", "同步的小手机功能与修复"],
    ["玩法参考", "fallen0930/ai-virtual-phone/tree/dev", "世界树分支与记忆隔离、小卷分段编辑与 AI 粘贴"],
    ["颜文字", "kaomojikan/kaomoji-data", "颜文字数据 · MIT"],
    ["文件阅读", "mozilla/pdf.js", "PDF 预览与翻页 · Apache 2.0"],
];
const extra = ["交互灵感", "SillyTavern/SillyTavern", "预设、正则处理与世界书 · AGPL-3.0"];

export function Credits() {
    const { account } = useAccount();
    const [allowed, setAllowed] = useState(false);
    useEffect(() => {
        let version = 0;
        function refresh() {
            const attempt = ++version;
            setAllowed(false);
            if (!document.hidden) void materialAccess().then(result => {
                if (attempt === version) setAllowed(Boolean(result));
            });
        }
        refresh();
        document.addEventListener("visibilitychange", refresh);
        return () => { version++; document.removeEventListener("visibilitychange", refresh); };
    }, [account?.id]);
    return <section style={{ padding: "12px 20px 64px", overflowY: "auto", height: "100%" }}>
        <p>谢谢每一位让 Float 慢慢长大的创作者 ♡</p>
        {(allowed ? [...sources, extra] : sources).map(([label, repo, description]) =>
            <div key={repo} style={{ marginBlock: 14, padding: 16, borderRadius: 18, background: "rgba(128,128,128,.08)" }}>
                <small>{label}</small>
                <a style={{ display: "block", marginBlock: 6, overflowWrap: "anywhere", color: "#087cea" }}
                   href={"https://github.com/" + repo} target="_blank" rel="noopener noreferrer">{repo}</a>
                {description}
            </div>)}
        <p>也感谢字体与插画作者。完整署名与许可请见项目的 <a href="https://github.com/shukuiz/ai-virtual-phone-/blob/main/NOTICE" target="_blank" rel="noopener noreferrer">NOTICE</a>。</p>
    </section>;
}
