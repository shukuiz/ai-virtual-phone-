self.onmessage = async ({ data }: { data: Blob }) => {
    try {
        self.postMessage(
            Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await data.arrayBuffer()))).join("."),
        );
    } catch {
        self.postMessage(null);
    }
};
export {};
