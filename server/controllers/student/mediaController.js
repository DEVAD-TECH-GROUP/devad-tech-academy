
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

// Resource download URLs expire after five minutes.
const MEDIA_URL_TTL_SECONDS = 5 * 60;

// Formats accepted by our upload configuration.
const ALLOWED_VIDEO_FORMATS = [
  "mp4",
  "mov",
  "avi",
  "mkv",
];

const ALLOWED_DOCUMENT_FORMATS = [
  "pdf",
  "doc",
  "docx",
  "ppt",
  "pptx",
];

// ============================================================
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const getExpiryTimestamp = () =>
  Math.floor(Date.now() / 1000) +
  MEDIA_URL_TTL_SECONDS;

const normalizeFormat = (format) => {
  if (!format || typeof format !== "string") {
    return null;
  }

  return format
    .trim()
    .replace(/^\./, "")
    .toLowerCase();
};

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

// ============================================================
// VERIFY CLOUDINARY AUTHENTICATED DELIVERY URL
// ============================================================

// Do not trust database metadata alone.
//
// The stored URL must also have the expected Cloudinary
// authenticated delivery structure.
//
// Expected video path:
// /<cloud_name>/video/authenticated/upload/...
//
// Expected document path:
// /<cloud_name>/raw/authenticated/upload/...
//
// This validates the stored URL structure. It does not
// independently query Cloudinary to prove the asset exists.


const isAuthenticatedCloudinaryAsset = (
  storedUrl,
  expectedResourceType
) => {
  if (
    !storedUrl ||
    typeof storedUrl !== "string"
  ) {
    return false;
  }

  try {
    const parsedUrl = new URL(storedUrl);

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.hostname !== "res.cloudinary.com"
    ) {
      return false;
    }

    const cloudName =
      cloudinary.config().cloud_name;

    if (!cloudName) {
      return false;
    }

    const segments = parsedUrl.pathname
      .split("/")
      .filter(Boolean);

    // Verify Cloudinary cloud name.
    if (segments[0] !== cloudName) {
      return false;
    }

    // Locate the expected resource type.
    const resourceIndex = segments.indexOf(
      expectedResourceType
    );

    if (resourceIndex === -1) {
      return false;
    }

    // Verify authenticated delivery.
    if (
      segments[resourceIndex + 1] !== "authenticated"
    ) {
      return false;
    }

    // A signed Cloudinary delivery URL has its
    // signature immediately after "authenticated".
    const signature =
      segments[resourceIndex + 2];

    if (
      !signature ||
      !/^s--[a-zA-Z0-9_-]+--$/.test(signature)
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
};

// ============================================================
// RESPONSE HEADERS
// ============================================================

const setPrivateResponseHeaders = (res) => {
  res.set(
    "Cache-Control",
    "private, no-store, max-age=0"
  );

  res.set("Pragma", "no-cache");
};

// ============================================================
// GET AUTHORIZED LESSON VIDEO URL
// ============================================================

export const getLessonVideo = asyncHandler(
  async (req, res) => {
    const { id } = req.params;

    // --------------------------------------------------------
    // Validate lesson ID
    // --------------------------------------------------------

    if (!isValidObjectId(id)) {
      return sendResponse(
        res,
        400,
        "Invalid lesson ID"
      );
    }

    // --------------------------------------------------------
    // Verify student lesson access
    // --------------------------------------------------------

    const access = await checkStudentLessonAccess({
      studentId: req.user._id,
      lessonId: id,
    });

    if (!access.allowed) {
      return sendResponse(
        res,
        access.statusCode || 403,
        access.message ||
          "You do not have access to this video"
      );
    }

    // --------------------------------------------------------
    // Get video
    // --------------------------------------------------------

    const lesson = access.lesson;
    const video = lesson.video;

    if (
      !video ||
      !video.public_id ||
      !video.url
    ) {
      return sendResponse(
        res,
        404,
        "Video not found"
      );
    }

    // --------------------------------------------------------
    // Verify stored delivery metadata
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // Verify actual Cloudinary URL structure
    // --------------------------------------------------------

    const validCloudinaryAsset =
      isAuthenticatedCloudinaryAsset(
        video.url,
        "video"
      );

    if (!validCloudinaryAsset) {
      return sendResponse(
        res,
        409,
        "The stored video does not have a valid authenticated Cloudinary delivery URL. Please contact the course instructor."
      );
    }

    // --------------------------------------------------------
    // Validate format
    // --------------------------------------------------------

    const format = normalizeFormat(
      video.format || getFormatFromUrl(video.url)
    );

    if (
      !format ||
      !ALLOWED_VIDEO_FORMATS.includes(format)
    ) {
      return sendResponse(
        res,
        409,
        "Video format is missing or unsupported. The instructor must re-upload this video."
      );
    }

    // --------------------------------------------------------
    // Validate public ID
    // --------------------------------------------------------

    if (
      typeof video.public_id !== "string" ||
      !video.public_id.trim()
    ) {
      return sendResponse(
        res,
        409,
        "Video configuration is invalid"
      );
    }

    // --------------------------------------------------------
    // Generate signed authenticated delivery URL
    // --------------------------------------------------------

    // Authenticated video assets require a signed delivery URL.
    //
    // Unlike private_download_url(), cloudinary.url() generates
    // a normal delivery URL suitable for browser video playback.
    //
    // IMPORTANT:
    // sign_url:true does not provide a five-minute expiry.
    // It signs the delivery URL but does not make it expire.
    //
    // Do not append transformations or modify the generated
    // URL after signing it.

    const videoUrl = cloudinary.url(
      video.public_id,
      {
        resource_type: "video",
        type: "authenticated",
        sign_url: true,
        secure: true,
        format,
      }
    );

    if (
      !videoUrl ||
      typeof videoUrl !== "string"
    ) {
      return sendResponse(
        res,
        500,
        "Unable to generate the video delivery URL"
      );
    }

    // --------------------------------------------------------
    // Response
    // --------------------------------------------------------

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

        delivery: {
          type: "authenticated",
          method: "signed_delivery_url",
          expiresAt: null,
          expiresIn: null,
        },
      }
    );
  }
);

// ============================================================
// GET AUTHORIZED RESOURCE DOWNLOAD URL
// ============================================================

export const downloadResource = asyncHandler(
  async (req, res) => {
    const { id } = req.params;

    // --------------------------------------------------------
    // Validate resource ID
    // --------------------------------------------------------

    if (!isValidObjectId(id)) {
      return sendResponse(
        res,
        400,
        "Invalid resource ID"
      );
    }

    // --------------------------------------------------------
    // Verify resource access
    // --------------------------------------------------------

    const access = await checkStudentResourceAccess({
      studentId: req.user._id,
      resourceId: id,
    });

    if (!access.allowed) {
      return sendResponse(
        res,
        access.statusCode || 403,
        access.message ||
          "You do not have permission to download this resource"
      );
    }

    // --------------------------------------------------------
    // Additional enrollment check
    // --------------------------------------------------------

    if (
      access.isPreview ||
      !access.enrollment
    ) {
      return sendResponse(
        res,
        403,
        "Enroll in this course before downloading resources"
      );
    }

    // --------------------------------------------------------
    // Get resource file
    // --------------------------------------------------------

    const resource = access.resource;
    const file = resource.file;

    if (
      !file ||
      !file.public_id ||
      !file.url
    ) {
      return sendResponse(
        res,
        404,
        "Resource file not found"
      );
    }

    // --------------------------------------------------------
    // Verify delivery metadata
    // --------------------------------------------------------

    if (
      file.deliveryType !== "authenticated" ||
      file.resourceType !== "raw"
    ) {
      return sendResponse(
        res,
        409,
        "This resource is not configured for protected delivery. Please contact the course instructor."
      );
    }

    // --------------------------------------------------------
    // Verify actual Cloudinary URL structure
    // --------------------------------------------------------

    const validCloudinaryAsset =
      isAuthenticatedCloudinaryAsset(
        file.url,
        "raw"
      );

    if (!validCloudinaryAsset) {
      return sendResponse(
        res,
        409,
        "The stored resource does not have a valid authenticated Cloudinary delivery URL. Please contact the course instructor."
      );
    }

    // --------------------------------------------------------
    // Validate file format
    // --------------------------------------------------------

    const format = normalizeFormat(file.format);

    if (
      !format ||
      !ALLOWED_DOCUMENT_FORMATS.includes(format)
    ) {
      return sendResponse(
        res,
        409,
        "Resource format is missing or unsupported. The instructor must re-upload this file."
      );
    }

    // --------------------------------------------------------
    // Validate public ID
    // --------------------------------------------------------

    if (
      typeof file.public_id !== "string" ||
      !file.public_id.trim()
    ) {
      return sendResponse(
        res,
        409,
        "Resource configuration is invalid"
      );
    }

    // --------------------------------------------------------
    // Generate temporary download URL
    // --------------------------------------------------------

    const expiresAt = getExpiryTimestamp();

    // private_download_url() generates a time-limited signed
    // download URL for authenticated raw assets.
    const downloadUrl =
      cloudinary.utils.private_download_url(
        file.public_id,
        format,
        {
          resource_type: "raw",
          type: "authenticated",
          expires_at: expiresAt,
          attachment: true,
        }
      );

    if (
      !downloadUrl ||
      typeof downloadUrl !== "string"
    ) {
      return sendResponse(
        res,
        500,
        "Unable to generate the resource download URL"
      );
    }

    // --------------------------------------------------------
    // Response
    // --------------------------------------------------------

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
          size: file.size,
          format,
        },

        download: {
          url: downloadUrl,
          expiresAt: new Date(
            expiresAt * 1000
          ).toISOString(),
          expiresIn: MEDIA_URL_TTL_SECONDS,
        },
      }
    );
  }
);
