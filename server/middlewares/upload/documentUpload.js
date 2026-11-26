
import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";

import cloudinary from "../../config/cloudinary.js";

import {
  UPLOAD_LIMITS,
  ALLOWED_FILE_TYPES,
} from "../../utils/constants.js";

// ============================================================
// DOCUMENT STORAGE
// ============================================================

const documentStorage = new CloudinaryStorage({
  cloudinary,

  params: async (req, file) => {
    const userId = req.user?._id || req.user?.id;

    if (!userId) {
      throw new Error(
        "Authenticated user is required before uploading a document"
      );
    }

    const originalName = file.originalname || "document";

    const extension = originalName
      .split(".")
      .pop()
      .toLowerCase();

    const nameWithoutExtension = originalName
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 80);

    const publicId = `${Date.now()}-${nameWithoutExtension}.${extension}`;

    return {
      folder: `devad-academy/documents/${userId}`,

      resource_type: "raw",

      // Protect original documents from public delivery.
      type: "authenticated",

      allowed_formats: [
        "pdf",
        "doc",
        "docx",
        "ppt",
        "pptx",
      ],

      public_id: publicId,
    };
  },
});

// ============================================================
// DOCUMENT FILTER
// ============================================================

const documentFilter = (req, file, cb) => {
  if (ALLOWED_FILE_TYPES.DOCUMENT.includes(file.mimetype)) {
    return cb(null, true);
  }

  return cb(
    new Error(
      "Invalid file type. Only PDF, DOC, DOCX, PPT, and PPTX files are allowed"
    ),
    false
  );
};

// ============================================================
// MULTER
// ============================================================

const documentUpload = multer({
  storage: documentStorage,

  limits: {
    fileSize: UPLOAD_LIMITS.DOCUMENT_SIZE,
  },

  fileFilter: documentFilter,
});

export default documentUpload;
