import { cleanStreamText, splitStreamPreviewSegments } from "./stream-preview";

self.onmessage = ({data}) => {
    const {id, raw, options} = data;
    const texts = splitStreamPreviewSegments(cleanStreamText(raw, options));
    self.postMessage({id, texts});
};
