/** Local, inert document extraction using the existing ZIP dependency. */
export type DocumentSection = { name: string; content: string };

export function splitDocumentText(text: string): DocumentSection[] {
    return text.trim().split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(content => ({
        name: content.split(/\n|[。！？]/)[0].trim().slice(0, 36) || "未命名条目", content,
    }));
}

export async function readDocumentSections(file: Blob, filename: string): Promise<DocumentSection[]> {
    if (file.size > 20 * 1024 * 1024) throw new Error("文件超过 20 MB");
    if (/\.(xlsx|zip)$/i.test(filename)) {
        const JSZip = (await import("jszip")).default;
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        if (/\.zip$/i.test(filename)) return [{ name: "压缩包目录", content: Object.keys(zip.files).join("\n") }];
        const parse = (text: string) => new DOMParser().parseFromString(text, "application/xml");
        const sharedFile = zip.file("xl/sharedStrings.xml");
        const shared = sharedFile ? Array.from(parse(await sharedFile.async("string")).getElementsByTagNameNS("*", "si")).map(si => Array.from(si.getElementsByTagNameNS("*", "t")).map(t => t.textContent || "").join("")) : [];
        const sections: DocumentSection[] = [];
        for (const path of Object.keys(zip.files).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()) {
            const xml = parse(await zip.file(path)!.async("string"));
            const rows = Array.from(xml.getElementsByTagNameNS("*", "row")).map(row => Array.from(row.getElementsByTagNameNS("*", "c")).map(cell => {
                const v = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
                if (cell.getAttribute("t") === "s") return shared[Number(v)] || "";
                if (cell.getAttribute("t") === "inlineStr") return cell.getElementsByTagNameNS("*", "t")[0]?.textContent || "";
                return v;
            }).join("\t"));
            sections.push({ name: path.split("/").pop() || "工作表", content: rows.join("\n") });
        }
        return sections;
    }
    if (!/\.docx$/i.test(filename)) return splitDocumentText(await file.text());
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const doc = zip.file("word/document.xml");
    if (!doc) throw new Error("无效的 DOCX");
    const xml = new DOMParser().parseFromString(await doc.async("string"), "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("无法读取 DOCX");
    const rel = zip.file("word/_rels/document.xml.rels");
    const links = new Map<string, string>();
    if (rel) {
        const relationXml = new DOMParser().parseFromString(await rel.async("string"), "application/xml");
        for (const item of Array.from(relationXml.getElementsByTagNameNS("*", "Relationship"))) {
            if (item.getAttribute("Type")?.endsWith("/hyperlink")) links.set(item.getAttribute("Id") || "", item.getAttribute("Target") || "");
        }
    }
    const sections: DocumentSection[] = [];
    let current: DocumentSection | null = null;
    for (const paragraph of Array.from(xml.getElementsByTagNameNS("*", "p"))) {
        let content = Array.from(paragraph.getElementsByTagNameNS("*", "t")).map(t => t.textContent || "").join("").trim();
        for (const link of Array.from(paragraph.getElementsByTagNameNS("*", "hyperlink"))) {
            const target = links.get(link.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || "");
            if (target && /^https?:/i.test(target) && !content.includes(target)) content += " " + target;
        }
        if (!content) continue;
        const style = paragraph.getElementsByTagNameNS("*", "pStyle")[0];
        const outline = paragraph.getElementsByTagNameNS("*", "outlineLvl")[0];
        const name = style?.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "val") || "";
        if (/^(heading|标题|title|[1-9]$)/i.test(name) || outline) {
            if (current?.content) sections.push(current);
            current = { name: content.slice(0, 80), content: "" };
        } else if (current) {
            current.content += (current.content ? "\n" : "") + content;
        } else sections.push(...splitDocumentText(content));
    }
    if (current?.content) sections.push(current);
    return sections;
}
