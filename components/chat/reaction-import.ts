export type Candidate = { name: string; group: string; blob?: Blob; url?: string; description?: string };
const clean = (s: string) =>
    s
        .replace(/[\[\]{}\r\n]/g, " ")
        .trim()
        .slice(0, 36);
export async function readFiles(files: File[]) {
    const result: Candidate[] = [];
    let bytes = 0;
    function append(group: string, name: string, blob?: Blob, url?: string, description?: string) {
        if (url && !/^https?:\/\//i.test(url)) return;
        bytes += blob?.size || 0;
        if (bytes > 80 * 1024 * 1024 || result.length >= 1000) throw Error("请分批导入，每批最多 1000 张、80 MB");
        result.push({
            group: clean(group) || "导入",
            name: clean(name) || "表情" + (result.length + 1),
            blob,
            url,
            description: description?.slice(0, 80),
        });
    }
    for (const file of files) {
        const base = file.name.replace(/\.[^.]+$/, "");
        if (file.size > 40 * 1024 * 1024) throw Error("单个文件请控制在 40 MB 内");
        if (/^image\/(png|gif|jpeg|webp)$/i.test(file.type)) {
            append("相册", base, file);
            continue;
        }
        if (/\.(txt|json)$/i.test(file.name)) {
            const raw = await file.text();
            const rows = /\.json$/i.test(file.name) ? JSON.parse(raw) : raw.split(/\r?\n/);
            for (const item of Array.isArray(rows)
                ? rows
                : Object.entries(rows).map(([name, url]) => ({ name, url }))) {
                const url = typeof item === "string" ? item.match(/https?:\/\/\S+/i)?.[0] : item?.url;
                if (typeof url === "string")
                    append(
                        base,
                        typeof item === "string" ? item.replace(url, "") : String(item.name || ""),
                        undefined,
                        url,
                        String(item.description || ""),
                    );
            }
            continue;
        }
        if (!/\.(zip|docx)$/i.test(file.name)) continue;
        const zip = await (await import("jszip")).default.loadAsync(await file.arrayBuffer());
        const doc = /\.docx$/i.test(file.name);
        const labels = new Map<string, string>();
        async function xml(path: string) {
            const entry = zip.file(path);
            if (!entry || (entry as any)._data?.uncompressedSize > 5000000) throw Error("无法读取文档");
            return new DOMParser().parseFromString(await entry.async("string"), "application/xml");
        }
        if (doc) {
            const rel = await xml("word/_rels/document.xml.rels");
            const body = await xml("word/document.xml");
            const targets = new Map(
                Array.from(
                    rel.getElementsByTagNameNS("*", "Relationship"),
                    (n) => [n.getAttribute("Id"), n.getAttribute("Target")] as const,
                ),
            );
            for (const img of Array.from(body.getElementsByTagNameNS("*", "blip"))) {
                const path = targets.get(img.getAttribute("r:embed"));
                let row: Element | null = img;
                while (row && !["tr", "p"].includes(row.localName)) row = row.parentElement;
                let table = row;
                while (table && table.localName !== "tr") table = table.parentElement;
                const desc = (table || row)?.textContent?.trim();
                if (path && desc) labels.set("word/" + path, clean(desc));
            }
            for (const url of targets.values())
                if (url && /^https?:\/\/.*\.(png|gif|jpe?g|webp)(\?.*)?$/i.test(url)) append(base, "", undefined, url);
        }
        for (const entry of Object.values(zip.files)) {
            if (entry.dir || (doc && !entry.name.startsWith("word/media/")) || /__MACOSX/.test(entry.name)) continue;
            const parts = entry.name.split("/");
            const name = parts.pop()!;
            const ext = name.match(/\.(png|gif|jpe?g|webp)$/i)?.[1].toLowerCase();
            if (!ext) continue;
            const size = (entry as any)._data?.uncompressedSize;
            if (!Number.isFinite(size) || size > 10000000 || bytes + size > 80000000) throw Error("压缩包解压后过大");
            const label = labels.get(entry.name);
            append(
                doc ? base : parts.join("/") || base,
                label || name.replace(/\.[^.]+$/, ""),
                new Blob([await entry.async("arraybuffer")], { type: "image/" + (ext === "jpg" ? "jpeg" : ext) }),
                undefined,
                label,
            );
        }
    }
    return result;
}
