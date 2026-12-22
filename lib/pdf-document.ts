import type { PDFDocumentProxy } from "pdfjs-dist";

export async function openPdfDocument(data: ArrayBuffer): Promise<PDFDocumentProxy> {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    return pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false }).promise;
}
export async function extractPdfText(file: Blob): Promise<string> {
    const doc = await openPdfDocument(await file.arrayBuffer());
    try {
        const sections: string[] = [];
        let chars = 0;
        for (let i = 1; i <= Math.min(30, doc.numPages) && chars < 24000; i++) {
            const page = await doc.getPage(i);
            const text = await page.getTextContent();
            const content = text.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
            sections.push("第 " + i + " 页\n" + content);
            chars += content.length;
        }
        return sections.join("\n\n").slice(0, 24000);
    } finally { await doc.destroy(); }
}
