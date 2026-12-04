
import mongoose from "mongoose";
import { RESOURCE_TYPES } from "../../utils/constants.js";

const resourceSchema = new mongoose.Schema(
  {
    // ========================================================
    // REFERENCES
    // ========================================================

    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
      index: true,
    },

    lesson: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lesson",
      default: null,
      index: true,
    },

    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // ========================================================
    // RESOURCE INFORMATION
    // ========================================================

    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },

    type: {
      type: String,
      enum: Object.values(RESOURCE_TYPES),
      required: true,
    },

    // ========================================================
    // FILE INFORMATION
    // ========================================================

    file: {

pageCount: {
  type: Number,
  default: null,
  min: 1,
},

readingRequiredSeconds: {
  type: Number,
  default: null,
  min: 30,
},

pageCountVerifiedAt: {
  type: Date,
  default: null,
},
      public_id: {
        type: String,
        required: true,
      },

      // Retained for compatibility and instructor-side
      // file management. Do not expose this directly to students.
      url: {
        type: String,
        required: true,
      },

      size: {
        type: Number,
        default: 0,
        min: 0,
      },

      format: {
        type: String,
        default: null,
      },

      // Cloudinary delivery type:
      // upload | private | authenticated
      //
      // No default is intentional. Existing records without
      // this value must be treated as legacy assets.
      deliveryType: {
        type: String,
        enum: ["upload", "private", "authenticated"],
      },

      // Cloudinary resource type:
      // image | video | raw
      resourceType: {
        type: String,
        enum: ["image", "video", "raw"],
      },
    },

    // ========================================================
    // DOWNLOAD INFORMATION
    // ========================================================

    totalDownloads: {
      type: Number,
      default: 0,
      min: 0,
    },

    // This flag is metadata only.
    // It must never bypass enrollment or access-stage checks.
    isPublic: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

// ============================================================
// INDEXES
// ============================================================

resourceSchema.index({ course: 1 });
resourceSchema.index({ lesson: 1 });
resourceSchema.index({ type: 1 });

const Resource = mongoose.model("Resource", resourceSchema);

export default Resource;
