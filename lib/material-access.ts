export async function materialAccess() {
    try {
        const res = await fetch("/api/material-access", { cache: "no-store" });
        if (!res.ok) return null;
        const { role, id } = await res.json();
        if (typeof id === "string" && id && (role === "admin" || role === "member")) return { role, id };
    } catch { /* Offline access defaults to native materials only. */ }
    return null;
}

function agreement(): Promise<boolean> {
    return new Promise(resolve => {
        const dialog = document.createElement("dialog");
        dialog.style.cssText = "border:none;border-radius:22px;padding:22px;width:min(86vw,380px);line-height:1.65;font-size:15px;color:CanvasText;background:Canvas;box-shadow:0 8px 40px #0003";
        dialog.innerHTML = `<form method="dialog">
          <strong>创作者权益与使用约定 ♡</strong>
          <p>Float 只读取角色卡，不提供第三方卡源。请先阅读原作者的使用声明。</p>
          <p>仅导入本人原创或作者明确允许在 Float 使用的作品。若作者限制平台或玩法，请遵守限制。授权不明时请先征得同意。</p>
          <p>未经授权，请勿转载、分发、修改或商用。</p>
          <label><input type="checkbox" required /> 我已阅读作品声明，确认有权将本次所选作品导入 Float。</label>
          <div style="display:flex;justify-content:space-between;margin-top:16px">
          <button type="submit" formnovalidate value="cancel">取消</button>
          <button type="submit" value="accept" disabled>确认导入</button></div></form>`;
        const check = dialog.querySelector("input")!;
        const accept = dialog.querySelector<HTMLButtonElement>('[value="accept"]')!;
        check.onchange = () => { accept.disabled = !check.checked; };
        dialog.onclose = () => {
            dialog.remove();
            resolve(dialog.returnValue === "accept" && check.checked);
        };
        document.body.append(dialog);
        dialog.showModal();
    });
}

export async function authorizeCard() {
    const denied = "文件里没有能认出来的材料。";
    const access = await materialAccess();
    if (!access) throw new Error(denied);
    const key = "float:card-consent:v1:" + access.id;
    if (access.role === "admin") {
        try { if (localStorage.getItem(key) === "yes") return; } catch {}
    }
    if (!await agreement()) throw new Error("已取消导入。");
    const current = await materialAccess();
    if (current?.id !== access.id || current.role !== access.role) throw new Error(denied);
    if (current.role === "admin") {
        try { localStorage.setItem(key, "yes"); } catch {}
    }
}
