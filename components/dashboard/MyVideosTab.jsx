"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { put } from "@vercel/blob/client";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { videoThreadTarget } from "@/lib/commentProtocol/target";
import { pickPanoramaPlaybackId } from "@/lib/panoramaMarket";

export function MyVideosTab({
  videos,
  onUploaded,
  onRequestReviews,
  onVideoDeleted,
  refreshLists,
  copyShareUrl,
  flash,
}) {
  const fileInputRef = useRef(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [previewVideoId, setPreviewVideoId] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState("");

  async function handleUpload(e) {
    e.preventDefault();
    if (!title.trim()) {
      flash("error", "Enter a video title.");
      return;
    }
    if (!file) {
      flash("error", "Choose a video file (.mp4, .webm, .mov, or .mkv).");
      return;
    }
    setUploading(true);
    flash("", "");
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ filename: file.name, sizeBytes: file.size }),
      });
      const signJson = await signRes.json().catch(() => ({}));
      if (!signRes.ok) {
        throw new Error(signJson.error || "Could not prepare upload");
      }

      let blobUrl = "";
      if (signJson.provider === "vercel-blob" && signJson.clientToken) {
        setUploadPct(1);
        flash("ok", "Uploading video file…");
        const uploaded = await put(signJson.storageKey, file, {
          access: "public",
          token: signJson.clientToken,
          onUploadProgress: (evt) => {
            if (evt?.percentage != null) {
              setUploadPct(Math.min(100, Math.round(evt.percentage)));
            }
          },
        });
        blobUrl = uploaded.url;
        setUploadPct(100);
      } else {
        throw new Error(signJson.note || "Video storage is not configured in this environment.");
      }

      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          storageKey: signJson.storageKey,
          blobUrl,
          title: title.trim(),
          description: description.trim(),
          filename: file.name,
          mimeType: file.type || "video/mp4",
        }),
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok) {
        throw new Error(vJson.error || "Failed to save video metadata");
      }

      setTitle("");
      setDescription("");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (vJson.video?.id) {
        onUploaded?.(vJson.video.id);
      }
      await refreshLists();
      flash("ok", "Video uploaded! You can now publish a review request.");
    } catch (err) {
      flash("error", err?.message || "Upload failed");
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  }

  async function toggleVideoPublic(video) {
    setBusyAction(`pub:${video.id}`);
    try {
      const next = !(video.is_public || video.isPublic);
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isPublic: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Update failed");
      await refreshLists();
      flash("ok", next ? "Video is now visible on Discover." : "Video set to private.");
    } catch (err) {
      flash("error", err?.message || "Could not update video visibility.");
    } finally {
      setBusyAction("");
    }
  }

  async function deleteVideo(video) {
    setBusyAction(`delvid:${video.id}`);
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Delete failed");
      onVideoDeleted?.(video.id);
      setConfirmDeleteVideoId("");
      await refreshLists();
      flash("ok", `Deleted "${video.title}".`);
    } catch (err) {
      flash("error", err?.message || "Could not delete video.");
    } finally {
      setBusyAction("");
    }
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <section className="panel" style={{ marginBottom: 0 }}>
        <h2>Upload a video cut</h2>
        <form onSubmit={handleUpload}>
          <div className="field">
            <label htmlFor="vid-title">Title</label>
            <input
              id="vid-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q4 Product Launch Ad — Cut A"
            />
          </div>
          <div className="field">
            <label htmlFor="vid-desc">Description / context (optional)</label>
            <textarea
              id="vid-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Target platform, target audience, what changed in this cut…"
            />
          </div>
          <div className="field">
            <label htmlFor="vid-file">Video file (.mp4, .webm, .mov, .mkv)</label>
            <input
              ref={fileInputRef}
              id="vid-file"
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mkv"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={uploading}>
            {uploading
              ? uploadPct > 0
                ? `Uploading (${uploadPct}%)…`
                : "Uploading…"
              : "Upload video"}
          </button>
          {uploading && uploadPct > 0 ? (
            <div
              role="progressbar"
              aria-valuenow={uploadPct}
              aria-valuemin={0}
              aria-valuemax={100}
              style={{
                marginTop: "0.5rem",
                height: 8,
                borderRadius: 999,
                background: "rgba(112, 155, 180, 0.25)",
                overflow: "hidden",
                maxWidth: 320,
              }}
            >
              <div
                style={{
                  width: `${uploadPct}%`,
                  height: "100%",
                  background: "#1b6d96",
                  transition: "width 0.15s ease",
                }}
              />
            </div>
          ) : null}
        </form>
      </section>

      <section className="panel" style={{ marginBottom: 0 }}>
        <h2>My uploaded videos ({videos.length})</h2>
        {videos.length === 0 ? (
          <p className="muted">Upload your first video above to start collecting feedback.</p>
        ) : (
          videos.map((v) => {
            const isPublic = Boolean(v.is_public || v.isPublic);
            const blobUrl = v.blob_url || v.blobUrl || "";
            const panId = pickPanoramaPlaybackId(v);
            const showingPreview = previewVideoId === v.id;
            const videoShareUrl = videoThreadTarget(v.id).id;
            return (
              <div key={v.id} className="item-card">
                <div className="item-card__head">
                  <div>
                    <strong>{v.title}</strong>{" "}
                    <span className={isPublic ? "badge badge--ok" : "badge badge--muted"}>
                      {isPublic ? "Public on Discover" : "Private"}
                    </span>
                    {v.description ? (
                      <p className="muted" style={{ margin: "0.25rem 0 0" }}>
                        {v.description}
                      </p>
                    ) : null}
                  </div>
                  <div className="cta-row">
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => setPreviewVideoId(showingPreview ? "" : v.id)}
                    >
                      {showingPreview ? "Hide preview" : "Preview"}
                    </button>
                    <Link
                      href={`/videos/${encodeURIComponent(v.id)}`}
                      className="btn btn-sm btn-secondary"
                    >
                      Video link
                    </Link>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() =>
                        copyShareUrl(
                          videoShareUrl,
                          isPublic
                            ? "Public video link (with embedded comments)"
                            : "Video link (publish to Discover so others can open it)",
                        )
                      }
                    >
                      Copy share link
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onRequestReviews(v.id)}
                    >
                      Request reviews
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={busyAction === `pub:${v.id}`}
                      onClick={() => toggleVideoPublic(v)}
                    >
                      {isPublic ? "Make private" : "Publish to Discover"}
                    </button>
                    {confirmDeleteVideoId === v.id ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={busyAction === `delvid:${v.id}`}
                          onClick={() => deleteVideo(v)}
                        >
                          {busyAction === `delvid:${v.id}` ? "Deleting…" : "Confirm delete"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={busyAction === `delvid:${v.id}`}
                          onClick={() => setConfirmDeleteVideoId("")}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busyAction === `delvid:${v.id}`}
                        onClick={() => setConfirmDeleteVideoId(v.id)}
                      >
                        Delete video
                      </button>
                    )}
                  </div>
                </div>
                {showingPreview ? (
                  <>
                    <PanoramaCreatorVideo
                      compact
                      panoramaVideoId={panId}
                      rmvVideoId={v.id}
                      fallbackBlobUrl={blobUrl}
                      title={v.title}
                    />
                    <CommentProtocolEmbed
                      targetUrl={videoShareUrl}
                      shareUrl={videoShareUrl}
                      compact
                      minHeight={380}
                      title={`Comment Protocol discussion for ${v.title}`}
                    />
                  </>
                ) : null}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
