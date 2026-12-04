
import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";

import cloudinary from "../../config/cloudinary.js";

import {
  UPLOAD_LIMITS,
  ALLOWED_FILE_TYPES,
} from "../../utils/constants.js";

// ============================================================
// LOGGING HELPERS
// ============================================================

const logVideoUpload = (label, data = {}) => {
  console.log(`\n========== ${label} ==========`);

  console.dir(data, {
    depth: 5,
    colors: true,
  });

  console.log("================================\n");
};

const logVideoUploadError = (label, error) => {
  console.error(`\n========== ${label} ==========`);

  console.error({
    name: error?.name,
    message: error?.message,
    http_code: error?.http_code,
    error: error?.error,
    stack: error?.stack,
  });

  console.error("================================\n");
};

// ============================================================
// CLOUDINARY CONFIGURATION CHECK
// ============================================================

const cloudinaryConfig = cloudinary.config();

logVideoUpload("VIDEO UPLOAD CLOUDINARY CONFIGURATION", {
  cloud_name: cloudinaryConfig.cloud_name,
  api_key_configured: Boolean(cloudinaryConfig.api_key),
  api_secret_configured: Boolean(cloudinaryConfig.api_secret),
  secure: cloudinaryConfig.secure,
});

// ============================================================
// VIDEO STORAGE
// ============================================================

const videoStorage = new CloudinaryStorage({
  cloudinary,

  params: async (req, file) => {
    try {
      const userId = req.user?._id || req.user?.id;

      if (!userId) {
        throw new Error(
          "Authenticated user is required before uploading a video."
        );
      }

      const originalName = file.originalname || "video";

      const fileName = originalName
        .replace(/\.[^/.]+$/, "")
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 80) || "video";

      const publicId = `${Date.now()}-${fileName}`;

      const params = {
        folder: `devad-academy/videos/${userId}`,

        resource_type: "video",

        // Keep videos protected.
        type: "authenticated",

        allowed_formats: [
          "mp4",
          "mov",
          "avi",
          "mkv",
        ],

        public_id: publicId,
      };

      logVideoUpload("VIDEO STORAGE PARAMETERS", {
        userId: String(userId),
        originalName,
        mimetype: file.mimetype,
        generatedPublicId: publicId,
        folder: params.folder,
        resource_type: params.resource_type,
        delivery_type: params.type,
        allowed_formats: params.allowed_formats,
      });

      return params;
    } catch (error) {
      logVideoUploadError("VIDEO STORAGE PARAMETER ERROR", error);
      throw error;
    }
  },
});

// ============================================================
// VIDEO FILTER
// ============================================================

const videoFilter = (req, file, cb) => {
  logVideoUpload("INCOMING VIDEO FILE", {
    originalname: file.originalname,
    mimetype: file.mimetype,
    encoding: file.encoding,
    fieldname: file.fieldname,
    authenticatedUser: req.user?._id || req.user?.id || null,
  });

  if (!ALLOWED_FILE_TYPES.VIDEO.includes(file.mimetype)) {
    const error = new Error(
      "Invalid file type. Only MP4, MOV, AVI, MKV allowed."
    );

    logVideoUploadError("VIDEO FILE FILTER REJECTED", error);

    return cb(error, false);
  }

  logVideoUpload("VIDEO FILE FILTER ACCEPTED", {
    originalname: file.originalname,
    mimetype: file.mimetype,
  });

  return cb(null, true);
};

// ============================================================
// MULTER ERROR HANDLING AND CLOUDINARY RESPONSE LOGGING
// ============================================================

const multerUpload = multer({
  storage: videoStorage,

  limits: {
    fileSize: UPLOAD_LIMITS.VIDEO_SIZE,
  },

  fileFilter: videoFilter,
});

const videoUpload = {
  single(fieldName) {
    const uploadSingle = multerUpload.single(fieldName);

    return (req, res, next) => {
      logVideoUpload("VIDEO UPLOAD REQUEST STARTED", {
        fieldName,
        method: req.method,
        url: req.originalUrl,
        userId: req.user?._id || req.user?.id || null,
      });

      uploadSingle(req, res, (error) => {
        if (error) {
          logVideoUploadError("MULTER / CLOUDINARY UPLOAD FAILED", error);

          return res.status(
            error instanceof multer.MulterError ? 400 : 500
          ).json({
            success: false,
            message: error.message || "Video upload failed.",
          });
        }

        if (!req.file) {
          logVideoUpload("VIDEO UPLOAD FINISHED WITHOUT A FILE");

          return res.status(400).json({
            success: false,
            message: "No video file was uploaded.",
          });
        }

        const file = req.file;

        logVideoUpload("CLOUDINARY VIDEO UPLOAD RESPONSE", {
          fieldname: file.fieldname,
          originalname: file.originalname,
          mimetype: file.mimetype,
          size: file.size,

          public_id: file.public_id,
          filename: file.filename,

          path: file.path,
          url: file.url,

          format: file.format,
          resource_type: file.resource_type,
          type: file.type,

          duration: file.duration,

          allFileProperties: file,
        });

        logVideoUpload("VIDEO UPLOAD MIDDLEWARE COMPLETED", {
          publicIdAvailable: Boolean(
            file.public_id || file.filename
          ),
          urlAvailable: Boolean(file.path || file.url),
          durationAvailable: Number(file.duration) > 0,
        });

        return next();
      });
    };
  },
};

export default videoUpload;
