
import mongoose from "mongoose";
import { LESSON_TYPES } from "../../utils/constants.js";

const lessonSchema = new mongoose.Schema(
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

    module: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Module",
      required: true,
      index: true,
    },

    // ========================================================
    // LESSON INFORMATION
    // ========================================================

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },

    type: {
      type: String,
      enum: Object.values(LESSON_TYPES),
      default: LESSON_TYPES.VIDEO,
    },

    // ========================================================
    // VIDEO INFORMATION
    // ========================================================

    video: {
      public_id: {
        type: String,
        default: null,
      },

      // Retained for compatibility and instructor-side
      // management. Do not expose this directly to students.
      url: {
        type: String,
        default: null,
      },

      // Duration is stored in minutes.
      duration: {
        type: Number,
        default: 0,
        min: 0,
      },

      thumbnail: {
        type: String,
        default: null,
      },

      // Cloudinary delivery type:
      // upload | private | authenticated
      //
      // No default is intentional for legacy compatibility.
      deliveryType: {
        type: String,
        enum: ["upload", "private", "authenticated"],
      },
      format: {
        type: String,
        default: null,
      },

      // Cloudinary resource type.
      resourceType: {
        type: String,
        enum: ["image", "video", "raw"],
      },
    },

    // ========================================================
    // TEXT CONTENT
    // ========================================================

    content: {
      type: String,
      default: "",
    },

    // ========================================================
    // ORDER AND PUBLICATION
    // ========================================================

    order: {
      type: Number,
      required: true,
      default: 0,
    },

    isFreePreview: {
      type: Boolean,
      default: false,
    },

    isPublished: {
      type: Boolean,
      default: false,
    },

    // ========================================================
    // RESOURCES
    // ========================================================

    resources: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Resource",
      },
    ],

    // ========================================================
    // NOTES
    // ========================================================

    notes: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

// ============================================================
// INDEXES
// ============================================================

lessonSchema.index({
  course: 1,
  module: 1,
  order: 1,
});

const Lesson = mongoose.model("Lesson", lessonSchema);

export default Lesson;
