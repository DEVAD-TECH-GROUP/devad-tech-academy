
import cloudinary from "../config/cloudinary.js";

// ============================================================
// CONFIGURATION
// ============================================================

const DEFAULT_EXPIRY_SECONDS = 10 * 60; // 10 minutes

const ALLOWED_RESOURCE_TYPES = [
  "image",
  "video",
  "raw",
];

const ALLOWED_DELIVERY_TYPES = [
  "private",
  "authenticated",
];

// ============================================================
// NORMALIZE FILE FORMAT
// ============================================================

const normalizeFormat = (format) => {
  if (!format || typeof format !== "string") {
    throw new Error("A valid media file format is required");
  }

  let normalized = format.trim().toLowerCase();

  // Support MIME values such as:
  // application/pdf
  // video/mp4
  if (normalized.includes("/")) {
    normalized = normalized.split("/").pop();
  }

  // Remove parameters such as:
  // application/pdf; charset=utf-8
  normalized = normalized.split(";")[0].trim();

  // Remove a leading dot.
  normalized = normalized.replace(/^\./, "");

  if (!/^[a-z0-9]+$/.test(normalized)) {
    throw new Error("Invalid media file format");
  }

  return normalized;
};

// ============================================================
// GENERATE TEMPORARY MEDIA URL
// ============================================================

export const generateTemporaryMediaUrl = ({
  publicId,
  format,
  resourceType,
  deliveryType,
  expiresInSeconds = DEFAULT_EXPIRY_SECONDS,
  attachment = false,
}) => {
  if (!publicId || typeof publicId !== "string") {
    throw new Error("Cloudinary public ID is required");
  }

  if (!ALLOWED_RESOURCE_TYPES.includes(resourceType)) {
    throw new Error("Invalid Cloudinary resource type");
  }

  if (!ALLOWED_DELIVERY_TYPES.includes(deliveryType)) {
    throw new Error("Unsupported Cloudinary delivery type");
  }

  if (
    !Number.isInteger(expiresInSeconds) ||
    expiresInSeconds < 60 ||
    expiresInSeconds > 3600
  ) {
    throw new Error(
      "Media URL expiry must be between 60 and 3600 seconds"
    );
  }

  const normalizedFormat = normalizeFormat(format);

  const expiresAt =
    Math.floor(Date.now() / 1000) + expiresInSeconds;

  return cloudinary.utils.private_download_url(
    publicId,
    normalizedFormat,
    {
      resource_type: resourceType,
      type: deliveryType,
      expires_at: expiresAt,
      attachment: Boolean(attachment),
    }
  );
};
