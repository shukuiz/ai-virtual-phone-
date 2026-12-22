"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { openPdfDocument } from "@/lib/pdf-document";

export function PdfFilePreview({ url }: { url: string }) {
    const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
    const [page, setPage] = useState(1);
    const [error, setError] = useState("");
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        let disposed = false;
        let opened: PDFDocumentProxy | null = null;
        const controller = new AbortController();
        setDoc(null); setPage(1); setError("");
        void (async () => {
            try {
                const response = await fetch(url, { signal: controller.signal });
                if (!response.ok) throw new Error("文件读取失败");
                const blob = await response.blob();
                if (blob.size > 20 * 1024 * 1024) throw new Error("文件超过预览限制");
                opened = await openPdfDocument(await blob.arrayBuffer());
                if (disposed) { await opened.destroy(); return; }
                setDoc(opened);
            } catch { if (!disposed) setError("无法预览 PDF，请下载原文件查看。"); }
        })();
        return () => { disposed = true; controller.abort(); if (opened) void opened.destroy(); };
    }, [url]);
    useEffect(() => {
        if (!doc || !canvas.current) return;
        let disposed = false;
        let task: RenderTask | undefined;
        const el = canvas.current;
        void (async () => {
            try {
                const loaded = await doc.getPage(page);
                if (disposed) return;
                const original = loaded.getViewport({ scale: 1 });
                const viewport = loaded.getViewport({ scale: Math.min(2, 1200 / original.width, 1800 / original.height) });
                el.width = Math.ceil(viewport.width); el.height = Math.ceil(viewport.height);
                const context = el.getContext("2d");
                if (!context) throw new Error("Canvas unavailable");
                task = loaded.render({ canvasContext: context, viewport });
                await task.promise;
            } catch { if (!disposed) setError("此页无法渲染，请下载原文件查看。"); }
        })();
        return () => { disposed = true; task?.cancel(); };
    }, [doc, page]);
    return <div className="flex flex-col gap-2">
        {error && <p>{error}</p>}
        {!doc && !error && <p>正在读取 PDF…</p>}
        <div style={{ maxHeight: "55vh", overflow: "auto" }}><canvas ref={canvas} style={{ width: "100%", height: "auto", display: doc ? "block" : "none" }} /></div>
        {doc && <div className="flex gap-2 items-center justify-center">
            <button className="ui-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>上一页</button>
            <span>{page} / {doc.numPages}</span>
            <button className="ui-btn" disabled={page >= doc.numPages} onClick={() => setPage(p => p + 1)}>下一页</button>
        </div>}
    </div>;
}
