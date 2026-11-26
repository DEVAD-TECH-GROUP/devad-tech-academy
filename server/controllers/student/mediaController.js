
import mongoose from "mongoose";

import cloudinary from "../../config/cloudinary.js";

import {
  checkStudentLessonAccess,
  checkStudentResourceAccess,
} from "../../utils/lessonAccess.js";

import sendResponse from "../../utils/sendResponse.js";
import asyncHandler from "../../middlewares/error/asyncHandler.js";


// ============================================================
// CONFIGURATION
// ============================================================

// Signed media URLs expire after five minutes.
const MEDIA_URL_TTL_SECONDS = 5 * 60;


// ============================================================
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);


const getExpiryTimestamp = () =>
  Math.floor(Date.now() / 1000) + MEDIA_URL_TTL_SECONDS;


const getFormatFromUrl = (url) => {
  if (!url || typeof url !== "string") {
    return null;
  }

  try {
    const pathname = new URL(url).pathname;
    const filename = pathname.split("/").pop() || "";
    const match = filename.match(/\.([a-zA-Z0-9]+)$/);

    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
};


const normalizeFormat = (format) => {
  if (!format || typeof format !== "string") {
    return null;
  }

  return format
    .trim()
    .replace(/^\./, "")
    .toLowerCase();
};


const setPrivateResponseHeaders = (res) => {
  res.set("Cache-Control", "private, no-store, max-age=0");
  res.set("Pragma", "no-cache");
};


// ============================================================
// GET AUTHORIZED LESSON VIDEO URL
// ============================================================

export const getLessonVideo = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return sendResponse(res, 400, "Invalid lesson ID");
  }

  // Verify course publication, lesson publication,
  // enrollment, payment, and installment-stage access.
  const access = await checkStudentLessonAccess({
    studentId: req.user._id,
    lessonId: id,
  });

  if (!access.allowed) {
    return sendResponse(
      res,
      access.statusCode || 403,
      access.message || "You do not have access to this video"
    );
  }

  const lesson = access.lesson;
  const video = lesson.video;

  if (!video || !video.public_id) {
    return sendResponse(res, 404, "Video not found");
  }

  // Do not generate signed URLs for legacy/public assets.
  // Their actual Cloudinary delivery type must be verified.
  if (
    video.deliveryType !== "authenticated" ||
    video.resourceType !== "video"
  ) {
    return sendResponse(
      res,
      409,
      "This video is not configured for protected delivery. Please contact the course instructor."
    );
  }

  // The Lesson schema may not yet store a format field.
  // Prefer it when present; otherwise extract it from the
  // existing Cloudinary URL.
  const format = normalizeFormat(
    video.format || getFormatFromUrl(video.url)
  );

  if (!format) {
    return sendResponse(
      res,
      409,
      "Video format is missing. The instructor must re-upload this video."
    );
  }

  const expiresAt = getExpiryTimestamp();

  // Generate a temporary signed Cloudinary URL.
  // This requires the asset to have actually been uploaded
  // with Cloudinary delivery type "authenticated".
  const videoUrl = cloudinary.utils.private_download_url(
    video.public_id,
    format,
    {
      resource_type: "video",
      type: "authenticated",
      expires_at: expiresAt,
      attachment: false,
    }
  );

  setPrivateResponseHeaders(res);

  return sendResponse(
    res,
    200,
    "Authorized video URL generated",
    {
      video: {
        url: videoUrl,
        format,
        duration: video.duration || 0,
      },
      expiresAt: new Date(expiresAt * 1000).toISOString(),
      expiresIn: MEDIA_URL_TTL_SECONDS,
    }
  );
});


// ============================================================
// GET AUTHORIZED RESOURCE DOWNLOAD URL
// ============================================================

export const downloadResource = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return sendResponse(res, 400, "Invalid resource ID");
  }

  // This checks the resource's lesson, course, enrollment,
  // installment stage, and course download permission.
  const access = await checkStudentResourceAccess({
    studentId: req.user._id,
    resourceId: id,
  });

  if (!access.allowed) {
    return sendResponse(
      res,
      access.statusCode || 403,
      access.message || "You do not have permission to download this resource"
    );
  }

  if (access.isPreview || !access.enrollment) {
    return sendResponse(
      res,
      403,
      "Enroll in this course before downloading resources"
    );
  }

  const resource = access.resource;

  if (!resource.file || !resource.file.public_id) {
    return sendResponse(res, 404, "Resource file not found");
  }

  // Resource files are uploaded as authenticated raw assets.
  if (
    resource.file.deliveryType !== "authenticated" ||
    resource.file.resourceType !== "raw"
  ) {
    return sendResponse(
      res,
      409,
      "This resource is not configured for protected delivery. Please contact the course instructor."
    );
  }

  const format = normalizeFormat(resource.file.format);

  if (!format) {
    return sendResponse(
      res,
      409,
      "Resource format is missing. The instructor must re-upload this file."
    );
  }

  const expiresAt = getExpiryTimestamp();

  // Create a temporary signed URL for the authenticated raw asset.
  const downloadUrl = cloudinary.utils.private_download_url(
    resource.file.public_id,
    format,
    {
      resource_type: "raw",
      type: "authenticated",
      expires_at: expiresAt,
      attachment: true,
    }
  );

  setPrivateResponseHeaders(res);

  return sendResponse(
    res,
    200,
    "Authorized resource download URL generated",
    {
      resource: {
        id: resource._id,
        name: resource.name,
        description: resource.description,
        type: resource.type,
        size: resource.file.size,
        format,
      },
      download: {
        url: downloadUrl,
        expiresAt: new Date(expiresAt * 1000).toISOString(),
        expiresIn: MEDIA_URL_TTL_SECONDS,
      },
    }
  );
});
