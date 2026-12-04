
import mongoose from "mongoose";

// ============================================================
// RESOURCE READING PROGRESS
// ============================================================

const resourceReadingSchema = new mongoose.Schema(
  {
    resource: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resource",
      required: true,
    },

    totalPages: {
      type: Number,
      required: true,
      min: 1,
    },

    requiredSeconds: {
      type: Number,
      required: true,
      min: 30,
    },

    highestPage: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Stores the distinct PDF pages visited by the student.
    visitedPages: {
      type: [Number],
      default: [],
      validate: {
        validator: (pages) =>
          pages.every(
            (page) =>
              Number.isInteger(page) && page >= 1
          ),
        message:
          "Visited pages must contain valid positive page numbers.",
      },
    },

    readingPercentage: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    activeSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },

    lastHeartbeatAt: {
      type: Date,
      default: null,
    },

    wasActive: {
      type: Boolean,
      default: false,
    },

    wasVisible: {
      type: Boolean,
      default: false,
    },

    reachedEnd: {
      type: Boolean,
      default: false,
    },
  },
  {
    _id: false,
  }
);

// ============================================================
// LESSON PROGRESS
// ============================================================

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

    videoWasPlaying: {
      type: Boolean,
      default: false,
    },

    videoWasVisible: {
      type: Boolean,
      default: false,
    },

    // ── Lesson reading progress ───────────────────────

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

    readingWasActive: {
      type: Boolean,
      default: false,
    },

    readingWasVisible: {
      type: Boolean,
      default: false,
    },

    // ── Attached resource reading progress ────────────

    resourceReadings: {
      type: [resourceReadingSchema],
      default: [],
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

// ============================================================
// INDEXES
// ============================================================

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

// ============================================================
// MODEL
// ============================================================

const Progress = mongoose.model(
  "Progress",
  progressSchema
);

export default Progress;
