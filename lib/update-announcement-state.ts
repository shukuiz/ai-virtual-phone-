// Store one acknowledgement per release ID. Reopening or temporarily rolling
// back to a previously acknowledged version must not show it again.
export const UPDATE_SEEN_PREFIX = "float_update_seen_";
export function updateSeenKey(id: string): string {
    return UPDATE_SEEN_PREFIX + id;
}
export function shouldShowUpdate(id: string | undefined, read: (key:string)=>string|null): boolean {
    return !!id && read(updateSeenKey(id)) !== "acknowledged";
}
