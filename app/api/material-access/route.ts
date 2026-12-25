import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";
import { getCurrentAccount } from "@/lib/server/account-auth";
import { isAdminAccount } from "@/lib/server/admin-auth";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const listed = (list: string | undefined, id: string) =>
    Boolean(id && list?.split(",").some(entry => entry.trim() === id));

export async function GET(request: NextRequest) {
    const local = isSelfHostedModeEnabled();
    const previous = request.cookies.get("float_device")?.value ?? "";
    const token = /^[0-9a-f]{64}$/.test(previous) ? previous : randomBytes(32).toString("hex");
    const device = "device_" + createHash("sha256").update(token).digest("hex");
    const account = local ? null : await getCurrentAccount(request);
    if (!local && account?.status !== "active") {
        return NextResponse.json({ role: "none" }, { status: 401, headers });
    }
    const id = local ? device : account!.id;
    const admin = local ? listed(process.env.FLOAT_ADMIN_DEVICES, id) : await isAdminAccount(account);
    const role = admin ? "admin" : listed(process.env.FLOAT_MATERIAL_MEMBERS, id) ? "member" : "none";
    const response = NextResponse.json({ role, id }, { headers });
    if (local && previous !== token) {
        response.cookies.set("float_device", token, {
            path: "/", httpOnly: true, sameSite: "strict", secure: request.nextUrl.protocol === "https:",
            maxAge: 365 * 86400,
        });
    }
    return response;
}
