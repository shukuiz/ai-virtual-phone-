"use client";

import { useCallback, useEffect, useState } from "react";
import { kvGet, kvSet, registerDynamicPrefix } from "@/lib/kv-db";
import { UPDATE_SEEN_PREFIX, shouldShowUpdate, updateSeenKey } from "@/lib/update-announcement-state";
import releaseData from "@/data/update-announcements.json";
import { OfflinePushRevampAnnouncement } from "./offline-push-revamp-announcement";

type UpdateEntry = {
    id: string;
    date: string;
    title: string;
    face: string;
    items: { title: string; body: string; entry?: string }[];
    note?: string;
};

const releases: UpdateEntry[] = releaseData;
registerDynamicPrefix(UPDATE_SEEN_PREFIX);

function shortDate(date: string) {
    return date.slice(5).replace("-", ".");
}

function UpdateDetails({release}: {release: UpdateEntry}) {
    return (
        <>
            <div className="float-update-items">
                {release.items.map((item) => (
                    <div className="float-update-item" key={item.title}>
                        <span className="float-update-item-dot" aria-hidden="true" />
                        <div>
                            <h3>{item.title}</h3>
                            <p>{item.body}</p>
                            {item.entry && <p className="float-update-entry">{item.entry}</p>}
                        </div>
                    </div>
                ))}
            </div>
            {release.note && <p className="float-update-note">{release.note}</p>}
        </>
    );
}

function LatestUpdateAnnouncement() {
    const latest = releases[0];
    const [open,setOpen] = useState(false);

    useEffect(() => {
        if (!shouldShowUpdate(latest?.id,kvGet)) return;
        const timer=window.setTimeout(() => {
            if (shouldShowUpdate(latest?.id,kvGet)) setOpen(true);
        },350);
        return () => window.clearTimeout(timer);
    },[latest?.id]);

    if (!open || !latest) return null;
    const acknowledge=()=>{
        kvSet(updateSeenKey(latest.id),"acknowledged");
        setOpen(false);
    };
    return (
        <div className="modal-overlay float-update-overlay" data-ui="modal">
            <section className="modal-dialog float-update-dialog" data-ui="modal-dialog"
                role="dialog" aria-modal="true" aria-labelledby="float-update-title"
                onKeyDown={event=>{
                    if (event.key === "Tab") event.preventDefault();
                    if (event.key === "Escape") { event.preventDefault(); acknowledge(); }
                }}>
                <div className="float-update-top">
                    <span className="float-update-tag">Float 更新日记</span>
                    <time dateTime={latest.date}>{shortDate(latest.date)}</time>
                </div>
                <div className="float-update-heading">
                    <h2 id="float-update-title">{latest.title}</h2>
                    <span>{latest.face}</span>
                </div>
                <div className="modal-body float-update-body">
                    <UpdateDetails release={latest}/>
                </div>
                <div className="modal-footer float-update-footer">
                    <button type="button" className="ui-btn ui-btn-primary float-update-confirm" autoFocus onClick={acknowledge}>收到啦 ♡</button>
                </div>
            </section>
        </div>
    );
}

// Keep the original important service notice; only show the release card after
// the former is acknowledged. No competing startup popups.
export function UpdateAnnouncementGate() {
    const [serviceNoticeDone,setServiceNoticeDone] = useState(false);
    const acknowledgeService = useCallback(()=>setServiceNoticeDone(true),[]);
    return serviceNoticeDone ? <LatestUpdateAnnouncement/> :
        <OfflinePushRevampAnnouncement onAcknowledged={acknowledgeService}/>;
}

export function UpdateHistory() {
    return (
        <div className="float-update-history">
            {releases.map((release,index)=> (
                <details key={release.id} className="float-update-history-card" open={index===0 ? true : undefined}>
                    <summary>
                        <div className="float-update-history-copy">
                            <time dateTime={release.date}>{release.date}{index===0 ? " · 最新" : ""}</time>
                            <h2>{release.title}</h2>
                            <span>{release.face}</span>
                        </div>
                        <span className="float-update-history-chevron" aria-hidden="true" />
                    </summary>
                    <UpdateDetails release={release}/>
                </details>
            ))}
        </div>
    );
}
