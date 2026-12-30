import { put } from "@vercel/blob/client";

function uploadViaXhrPut({ url, file, contentType, headers = {}, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    if (contentType) {
      xhr.setRequestHeader("Content-Type", contentType);
    }
    for (const [k, v] of Object.entries(headers || {})) {
      if (v != null && v !== "") xhr.setRequestHeader(k, String(v));
    }
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0 && typeof onProgress === "function") {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ status: xhr.status });
      } else {
        reject(new Error(`Direct media upload failed (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error during direct media upload"));
    xhr.onabort = () => reject(new Error("Upload was canceled"));
    xhr.send(file);
  });
}

async function uploadViaBunnyTus({ signJson, file, onProgress }) {
  // Create TUS upload resource on Bunny Stream
  const metaPairs = [
    `filename ${btoa(unescape(encodeURIComponent(file.name || "video.mp4")))}`,
    `filetype ${btoa(unescape(encodeURIComponent(signJson.contentType || file.type || "video/mp4")))}`,
  ];
  const createRes = await fetch(signJson.tusEndpoint, {
    method: "POST",
    headers: {
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(file.size),
      "Upload-Metadata": metaPairs.join(","),
      AuthorizationSignature: signJson.authSignature,
      AuthorizationExpire: String(signJson.authExpire),
      VideoId: signJson.videoGuid,
      LibraryId: String(signJson.libraryId),
    },
  });
  if (!createRes.ok) {
    throw new Error(`Bunny Stream upload init failed (HTTP ${createRes.status})`);
  }
  const location = createRes.headers.get("location");
  if (!location) {
    throw new Error("Bunny Stream did not return a TUS upload location");
  }
  const uploadUrl = location.startsWith("http")
    ? location
    : new URL(location, signJson.tusEndpoint).toString();

  // Stream chunks via TUS PATCH (8 MB chunks) for large video reliability
  const CHUNK_SIZE = 8 * 1024 * 1024;
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + CHUNK_SIZE);
    const chunk = file.slice(offset, end);
    const patchRes = await fetch(uploadUrl, {
      method: "PATCH",
      headers: {
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream",
        AuthorizationSignature: signJson.authSignature,
        AuthorizationExpire: String(signJson.authExpire),
        VideoId: signJson.videoGuid,
        LibraryId: String(signJson.libraryId),
      },
      body: chunk,
    });
    if (!patchRes.ok) {
      throw new Error(`Bunny Stream chunk upload failed (HTTP ${patchRes.status})`);
    }
    const nextOffset = Number(patchRes.headers.get("upload-offset"));
    offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : end;
    onProgress?.(Math.min(100, Math.round((offset / file.size) * 100)));
  }

  return {
    storageKey: signJson.storageKey,
    blobUrl: signJson.playbackUrl,
    streamUrl: signJson.playbackUrl,
    thumbnailUrl: signJson.thumbnailUrl || "",
    uploadReceipt: signJson.uploadReceipt || "",
  };
}

/**
 * Uploads a creator media file using the server-selected provider:
 * - `bunny-stream`: direct TUS upload to Bunny Stream (free HLS transcoding + auto thumbnail)
 * - `r2`: direct SigV4 presigned PUT to Cloudflare R2 ($0 egress)
 * - `vercel-blob`: multipart client upload (`multipart: true`)
 */
export async function uploadSignedMediaFile({ signJson, file, onProgress }) {
  if (!signJson || !file) {
    throw new Error("Missing upload configuration or file.");
  }

  if (signJson.provider === "bunny-stream" && signJson.tusEndpoint && signJson.authSignature) {
    return uploadViaBunnyTus({ signJson, file, onProgress });
  }

  if (signJson.provider === "r2" && signJson.uploadUrl) {
    await uploadViaXhrPut({
      url: signJson.uploadUrl,
      file,
      contentType: signJson.contentType || file.type || "application/octet-stream",
      onProgress,
    });
    return {
      storageKey: signJson.storageKey,
      blobUrl: signJson.publicUrl || signJson.playbackUrl || "",
      streamUrl: signJson.streamPublicUrl || "",
      thumbnailUrl: "",
      uploadReceipt: signJson.uploadReceipt || "",
    };
  }

  if (signJson.provider === "vercel-blob" && signJson.clientToken) {
    const uploaded = await put(signJson.storageKey, file, {
      access: "public",
      multipart: true,
      token: signJson.clientToken,
      onUploadProgress: (evt) => {
        if (evt?.percentage != null) {
          onProgress?.(Math.min(100, Math.round(evt.percentage)));
        }
      },
    });
    return {
      storageKey: signJson.storageKey,
      blobUrl: uploaded.url,
      streamUrl: "",
      thumbnailUrl: "",
      uploadReceipt: signJson.uploadReceipt || "",
    };
  }

  throw new Error(signJson.note || "Media storage is not configured in this environment.");
}
