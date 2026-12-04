
import mongoose from "mongoose";

const progressSchema = new mongoose.Schema(
  {
    // ── References ────────────────────────────────────
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },

    lesson: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lesson",
      required: true,
    },

    enrollment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Enrollment",
      required: true,
    },

    // ── Completion ────────────────────────────────────
    isCompleted: {
      type: Boolean,
      default: false,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    // ── Video progress ────────────────────────────────
    // These values must be calculated and updated by
    // the backend, not accepted as cumulative totals
    // from the browser.

    watchedDuration: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalDuration: {
      type: Number,
      default: 0,
      min: 0,
    },

    watchedPercentage: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    lastPosition: {
      type: Number,
      default: 0,
      min: 0,
    },

    videoLastHeartbeatAt: {
      type: Date,
      default: null,
    },

    // ── Reading progress ──────────────────────────────
    // Active reading time is accumulated by the server
    // from successive valid heartbeat requests.

    readingActiveSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },

    readingMaxScrollPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    readingLastHeartbeatAt: {
      type: Date,
      default: null,
    },

    readingReachedEnd: {
      type: Boolean,
      default: false,
    },

    // ── General activity ──────────────────────────────
    notes: {
      type: String,
      default: null,
    },

    accessCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    lastAccessedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// ── Indexes ───────────────────────────────────────────
progressSchema.index(
  { student: 1, lesson: 1 },
  { unique: true }
);

progressSchema.index({
  student: 1,
  course: 1,
});

progressSchema.index({
  enrollment: 1,
});

const Progress = mongoose.model(
  "Progress",
  progressSchema
);

export default Progress;
