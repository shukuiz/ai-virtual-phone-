"use client";

import { useState } from "react";
import { Info, ShieldAlert, Github } from "lucide-react";
import { typeset } from "@/lib/cjk-typeset";

const AI_CONTENT_TEXT = typeset("本应用内的所有角色对话、动态内容均为人工智能模型自动生成。生成内容不代表本平台的立场与观点，亦不对应任何现实中的人物、事件。用户应当自行辨别并承担使用风险。");
const PRIVACY_TEXT = typeset("您的日记、聊天记录及身份预设等敏感数据默认保存在本地浏览器中（LocalStorage/IndexedDB）。清理浏览器缓存可能会导致数据丢失，请注意妥善备份。");
const DEPLOY_TEXT = typeset("本项目仅供个人及亲友使用，GitHub 仓库为 xiaolongbao0709/ai-virtual-phone。如果你并非从该 GitHub 仓库自行部署，而是从其他小手机或网站进入，那么你被骗了，请自己前往仓库部署，不要使用别人未获授权的网站。");
const REPO_URL = typeset("https://github.com/xiaolongbao0709/ai-virtual-phone");

export function AboutDeclaration() {
    const [identity, setIdentity] = useState("");
    async function identify() {
        try {
            const response = await fetch("/api/material-access", { cache: "no-store" });
            const result = await response.json();
            if (!response.ok || !result.id) throw new Error();
            setIdentity(result.id);
        } catch { setIdentity("暂时无法获取，请联网后重试。"); }
    }
    return (
        <div className="flex flex-col gap-5 h-full">
            <p className="card-section-label m-0 mx-2">免责声明</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <ShieldAlert size={20} className="shrink-0 mt-0.5 text-[var(--c-warning)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">AI 生成内容声明</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{AI_CONTENT_TEXT}</span>
                    </div>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex items-start gap-3">
                    <Info size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-active)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">隐私与数据安全</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{PRIVACY_TEXT}</span>
                    </div>
                </div>
            </div>

            <p className="card-section-label m-0 mx-2">相关信息</p>
            <div className="g-card">
                <button type="button" onClick={identify}>查看授权 ID</button>
                {identity && <p style={{ overflowWrap: "anywhere", userSelect: "text", WebkitUserSelect: "text" }}>{identity}</p>}
            </div>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <Github size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-rose)]" />
                    <div className="flex flex-col gap-2 min-w-0">
                        <span className="menu-label font-semibold">使用与部署声明</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{DEPLOY_TEXT}</span>
                        <a
                            href={REPO_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="menu-desc ts-13 !mt-0 break-all underline text-[var(--c-icon-active)]"
                        >
                            {REPO_URL}
                        </a>
                    </div>
                </div>
            </div>

        </div>
    );
}
