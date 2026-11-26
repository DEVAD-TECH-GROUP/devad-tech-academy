
import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";

import cloudinary from "../../config/cloudinary.js";

import {
  UPLOAD_LIMITS,
  ALLOWED_FILE_TYPES,
} from "../../utils/constants.js";

// ============================================================
// VIDEO STORAGE
// ============================================================

const videoStorage = new CloudinaryStorage({
  cloudinary,

  params: async (req, file) => {
    const userId = req.user?._id || req.user?.id;

    if (!userId) {
      throw new Error(
        "Authenticated user is required before uploading a video"
      );
    }

    const originalName = file.originalname || "video";

    const fileName = originalName
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 80);

    return {
      folder: `devad-academy/videos/${userId}`,

      resource_type: "video",

      // Protect videos from ordinary public delivery.
      type: "authenticated",

      allowed_formats: [
        "mp4",
        "mov",
        "avi",
        "mkv",
      ],

      public_id: `${Date.now()}-${fileName}`,
    };
  },
});

// ============================================================
// VIDEO FILTER
// ============================================================

const videoFilter = (req, file, cb) => {
  if (ALLOWED_FILE_TYPES.VIDEO.includes(file.mimetype)) {
    return cb(null, true);
  }

  return cb(
    new Error(
      "Invalid file type. Only MP4, MOV, AVI, MKV allowed"
    ),
    false
  );
};

// ============================================================
// MULTER
// ============================================================

const videoUpload = multer({
  storage: videoStorage,

  limits: {
    fileSize: UPLOAD_LIMITS.VIDEO_SIZE,
  },

  fileFilter: videoFilter,
});

export default videoUpload;

