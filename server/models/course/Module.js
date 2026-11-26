
import mongoose from "mongoose";

const moduleSchema = new mongoose.Schema(
  {
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      maxlength: 500,
      default: null,
    },

    order: {
      type: Number,
      required: true,
      default: 0,
    },

    // Installment stage required to access this module.
    // Stage 1 is available after the first installment.
    accessStage: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "Access stage must be a whole number",
      },
    },

    totalLessons: {
      type: Number,
      default: 0,
    },

    totalDuration: {
      type: Number,
      default: 0,
    },

    isPublished: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

moduleSchema.index({ course: 1, order: 1 });
moduleSchema.index({ course: 1, accessStage: 1 });

const Module = mongoose.model("Module", moduleSchema);

export default Module;
