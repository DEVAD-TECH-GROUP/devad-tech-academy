import mongoose from "mongoose";
import cloudinary from "../../config/cloudinary.js";

import Lesson from "../../models/course/Lesson.js";
import Module from "../../models/course/Module.js";
import Course from "../../models/course/Course.js";
import Resource from "../../models/course/Resource.js";
import Enrollment from "../../models/learning/Enrollment.js";
import Progress from "../../models/learning/Progress.js";

import sendResponse from "../../utils/sendResponse.js";
import asyncHandler from "../../middlewares/error/asyncHandler.js";

import {
  createLessonValidator,
  updateLessonValidator,
} from "../../validators/instructor/lessonValidator.js";

import { RESOURCE_TYPES } from "../../utils/constants.js";

// ============================================================
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const getUploadedPublicId = (file) =>
  file?.public_id || file?.filename || null;

const getUploadedFileUrl = (file) =>
  file?.path || file?.secure_url || file?.url || null;

const getFileFormat = (file) => {
  if (file?.format) {
    return file.format.toLowerCase();
  }

  const filename = file?.originalname || "";
  const match = filename.match(/\.([a-zA-Z0-9]+)$/);

  return match ? match[1].toLowerCase() : null;
};

// ============================================================
// CLOUDINARY VIDEO DURATION
// ============================================================

/**
 * Retrieves actual video duration from Cloudinary.
 *
 * Cloudinary returns duration in seconds.
 * Lesson.video.duration is stored in minutes.
 */

const getCloudinaryVideoDuration = async (publicId) => {
  if (!publicId) {
    throw new Error("Cloudinary video public ID is missing.");
  }

  console.log("\n========== CLOUDINARY VIDEO METADATA LOOKUP ==========");
  console.log("Public ID:", publicId);

  const asset = await cloudinary.api.resource(publicId, {
    resource_type: "video",
    type: "authenticated",
    media_metadata: true,
  });

  console.log("========== CLOUDINARY VIDEO ASSET ==========");

  console.dir(
    {
      public_id: asset.public_id,
      resource_type: asset.resource_type,
      type: asset.type,
      format: asset.format,
      bytes: asset.bytes,
      duration: asset.duration,
      media_metadata: asset.media_metadata,
    },
    { depth: 5 }
  );

  const durationSeconds = Number(asset.duration);

  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    throw new Error(
      `Cloudinary returned an invalid video duration: ${asset.duration}`
    );
  }

  const durationMinutes = durationSeconds / 60;

  console.log("========== VERIFIED VIDEO DURATION ==========");

  console.log({
    durationSeconds,
    durationMinutes,
  });

  return {
    durationSeconds,
    durationMinutes,
    format: asset.format,
    bytes: asset.bytes,
    publicId: asset.public_id,
  };
};

// ============================================================
// CLOUDINARY DELIVERY VERIFICATION
// ============================================================

const verifyCloudinaryDelivery = (
  fileUrl,
  expectedResourceType
) => {
  if (!fileUrl || typeof fileUrl !== "string") {
    return false;
  }

  try {
    const parsedUrl = new URL(fileUrl);

    if (
      parsedUrl.protocol !== "https:" ||
      !parsedUrl.hostname.endsWith("cloudinary.com")
    ) {
      return false;
    }

    const segments = parsedUrl.pathname
      .split("/")
      .filter(Boolean);

    const resourceIndex = segments.indexOf(
      expectedResourceType
    );

    if (resourceIndex === -1) {
      return false;
    }

    if (
      segments[resourceIndex + 1] !== "authenticated"
    ) {
      return false;
    }

    const signature = segments[resourceIndex + 2];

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
// RESOURCE HELPERS
// ============================================================

const inferResourceType = (filename) => {
  const extension = filename
    ?.split(".")
    .pop()
    ?.toLowerCase();

  switch (extension) {
    case "pdf":
      return RESOURCE_TYPES.PDF;

    case "ppt":
    case "pptx":
      return RESOURCE_TYPES.SLIDES;

    case "mp4":
    case "mov":
    case "avi":
    case "mkv":
      return RESOURCE_TYPES.VIDEO;

    default:
      return RESOURCE_TYPES.OTHER;
  }
};

// ============================================================
// INSTRUCTOR OWNERSHIP HELPERS
// ============================================================

const getInstructorCourse = async (
  moduleId,
  instructorId
) => {
  const module = await Module.findById(moduleId);

  if (!module) {
    return {
      error: {
        status: 404,
        message: "Module not found",
      },
    };
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: instructorId,
  });

  if (!course) {
    return {
      error: {
        status: 404,
        message: "Course not found",
      },
    };
  }

  return { module, course };
};

const getInstructorLesson = async (
  lessonId,
  instructorId
) => {
  const lesson = await Lesson.findById(lessonId);

  if (!lesson) {
    return {
      error: {
        status: 404,
        message: "Lesson not found",
      },
    };
  }

  const course = await Course.findOne({
    _id: lesson.course,
    instructor: instructorId,
  });

  if (!course) {
    return {
      error: {
        status: 404,
        message: "Course not found",
      },
    };
  }

  return { lesson, course };
};

// ============================================================
// GET LESSONS
// ============================================================

export const getLessons = asyncHandler(async (req, res) => {
  const { moduleId } = req.params;

  if (!isValidObjectId(moduleId)) {
    return sendResponse(res, 400, "Invalid module ID");
  }

  const result = await getInstructorCourse(
    moduleId,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { course } = result;

  const lessons = await Lesson.find({
    module: moduleId,
    course: course._id,
  })
    .sort({
      order: 1,
      createdAt: 1,
    })
    .populate(
      "resources",
      "name description type file totalDownloads isPublic"
    );

  return sendResponse(
    res,
    200,
    "Lessons retrieved successfully",
    lessons
  );
});

// ============================================================
// GET SINGLE LESSON
// ============================================================

export const getLesson = asyncHandler(async (req, res) => {
  const { moduleId, id } = req.params;

  if (
    !isValidObjectId(moduleId) ||
    !isValidObjectId(id)
  ) {
    return sendResponse(
      res,
      400,
      "Invalid module or lesson ID"
    );
  }

  const result = await getInstructorCourse(
    moduleId,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { course } = result;

  const lesson = await Lesson.findOne({
    _id: id,
    module: moduleId,
    course: course._id,
  }).populate(
    "resources",
    "name description type file totalDownloads isPublic"
  );

  if (!lesson) {
    return sendResponse(res, 404, "Lesson not found");
  }

  return sendResponse(
    res,
    200,
    "Lesson retrieved successfully",
    lesson
  );
});

// ============================================================
// CREATE LESSON
// ============================================================

export const createLesson = asyncHandler(async (req, res) => {
  const { moduleId } = req.params;

  if (!isValidObjectId(moduleId)) {
    return sendResponse(res, 400, "Invalid module ID");
  }

  const { error, value } = createLessonValidator(req.body);

  if (error) {
    return sendResponse(
      res,
      400,
      error.details
        .map((detail) => detail.message)
        .join(", ")
    );
  }

  const result = await getInstructorCourse(
    moduleId,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { module, course } = result;

  const lessonCount = await Lesson.countDocuments({
    course: course._id,
    module: module._id,
  });

  const {
    duration,
    ...lessonData
  } = value;

  const shouldPublish =
    module.isPublished === true &&
    course.status === "published";

  const lesson = await Lesson.create({
    ...lessonData,

    module: module._id,
    course: course._id,

    order:
      value.order !== undefined
        ? value.order
        : lessonCount,

    isPublished: shouldPublish,

    video: {
      duration:
        duration !== undefined
          ? Number(duration)
          : 0,
    },
  });

  await Module.updateOne(
    {
      _id: module._id,
      course: course._id,
    },
    {
      $inc: {
        totalLessons: 1,
      },
    }
  );

  await Course.updateOne(
    {
      _id: course._id,
    },
    {
      $inc: {
        totalLessons: 1,
      },
    }
  );

  return sendResponse(
    res,
    201,
    "Lesson created successfully",
    lesson
  );
});

// ============================================================
// UPDATE LESSON
// ============================================================

export const updateLesson = asyncHandler(async (req, res) => {
  const { moduleId, id } = req.params;

  if (
    !isValidObjectId(moduleId) ||
    !isValidObjectId(id)
  ) {
    return sendResponse(
      res,
      400,
      "Invalid module or lesson ID"
    );
  }

  if (
    Object.prototype.hasOwnProperty.call(
      req.body,
      "isPublished"
    )
  ) {
    return sendResponse(
      res,
      400,
      "Lesson publication is controlled by its parent module"
    );
  }

  const { error, value } = updateLessonValidator(req.body);

  if (error) {
    return sendResponse(
      res,
      400,
      error.details
        .map((detail) => detail.message)
        .join(", ")
    );
  }

  const result = await getInstructorCourse(
    moduleId,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { course } = result;

  const lesson = await Lesson.findOne({
    _id: id,
    module: moduleId,
    course: course._id,
  });

  if (!lesson) {
    return sendResponse(res, 404, "Lesson not found");
  }

  const {
    duration,
    ...lessonData
  } = value;

  Object.assign(lesson, lessonData);

  // Once a video is uploaded, its duration is owned by uploadVideo
  // (verified from Cloudinary). Never let a form value overwrite it.
  const hasUploadedVideo = Boolean(lesson.video?.public_id);

  if (duration !== undefined && !hasUploadedVideo) {
    lesson.video = {
      ...(lesson.video?.toObject?.() || lesson.video || {}),
      duration: Number(duration),
    };

    lesson.markModified("video");
  }

  await lesson.save();

  return sendResponse(
    res,
    200,
    "Lesson updated successfully",
    lesson
  );
});

// ============================================================
// DELETE LESSON
// ============================================================

export const deleteLesson = asyncHandler(async (req, res) => {
  const { moduleId, id } = req.params;

  if (
    !isValidObjectId(moduleId) ||
    !isValidObjectId(id)
  ) {
    return sendResponse(
      res,
      400,
      "Invalid module or lesson ID"
    );
  }

  const result = await getInstructorCourse(
    moduleId,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { course } = result;

  const lesson = await Lesson.findOne({
    _id: id,
    module: moduleId,
    course: course._id,
  });

  if (!lesson) {
    return sendResponse(
      res,
      404,
      "Lesson not found"
    );
  }

  const [hasEnrollment, hasProgress] = await Promise.all([
    Enrollment.exists({
      course: course._id,
    }),

    Progress.exists({
      lesson: lesson._id,
    }),
  ]);

  if (hasEnrollment || hasProgress) {
    return sendResponse(
      res,
      409,
      "This lesson cannot be deleted because students have enrollment or learning records associated with it. Unpublish the lesson instead."
    );
  }

  await Resource.deleteMany({
    lesson: lesson._id,
  });

  await Lesson.deleteOne({
    _id: lesson._id,
    module: moduleId,
    course: course._id,
  });

  await Module.updateOne(
    {
      _id: moduleId,
      course: course._id,
      totalLessons: { $gt: 0 },
    },
    {
      $inc: {
        totalLessons: -1,
      },
    }
  );

  await Course.updateOne(
    {
      _id: course._id,
      totalLessons: { $gt: 0 },
    },
    {
      $inc: {
        totalLessons: -1,
      },
    }
  );

  return sendResponse(
    res,
    200,
    "Lesson and its associated resource records deleted successfully"
  );
});

// ============================================================
// UPLOAD VIDEO
// ============================================================

export const uploadVideo = asyncHandler(async (req, res) => {
  const { id } = req.params;

  console.log(
    "\n========== INSTRUCTOR VIDEO UPLOAD CONTROLLER =========="
  );

  console.log({
    lessonId: id,
    instructorId: req.user?._id,
    fileReceived: Boolean(req.file),
  });

  if (!isValidObjectId(id)) {
    return sendResponse(res, 400, "Invalid lesson ID");
  }

  if (!req.file) {
    return sendResponse(res, 400, "No video uploaded");
  }

  const result = await getInstructorLesson(
    id,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { lesson } = result;

  const publicId = getUploadedPublicId(req.file);
  const videoUrl = getUploadedFileUrl(req.file);
  const uploadedFormat = getFileFormat(req.file);

  console.log("UPLOADED VIDEO FILE:", {
    publicId,
    videoUrl,
    uploadedFormat,
    filename: req.file.filename,
    path: req.file.path,
    size: req.file.size,
  });

  if (!publicId || !videoUrl) {
    return sendResponse(
      res,
      500,
      "Cloudinary did not return the required video information"
    );
  }

  if (!verifyCloudinaryDelivery(videoUrl, "video")) {
    return sendResponse(
      res,
      502,
      "Cloudinary video upload could not be verified as authenticated. The asset must not be marked as protected."
    );
  }

  // ----------------------------------------------------------
  // VERIFY CLOUDINARY VIDEO METADATA
  // ----------------------------------------------------------

  let videoMetadata;

  try {
    videoMetadata = await getCloudinaryVideoDuration(publicId);
  } catch (error) {
    console.error(
      "\n========== CLOUDINARY VIDEO METADATA ERROR =========="
    );

    console.error({
      message: error.message,
      http_code: error.http_code,
      name: error.name,
      publicId,
    });

    console.error(error);

    return sendResponse(
      res,
      502,
      "Video was uploaded, but its actual duration could not be verified. Please try again."
    );
  }

  const {
    durationSeconds,
    durationMinutes,
    format: cloudinaryFormat,
  } = videoMetadata;

  const finalFormat =
    cloudinaryFormat || uploadedFormat || "mp4";

  // ----------------------------------------------------------
  // SAVE VIDEO METADATA EXPLICITLY
  // ----------------------------------------------------------

  lesson.set("video.public_id", publicId);
  lesson.set("video.url", videoUrl);
  lesson.set("video.format", finalFormat);
  lesson.set("video.duration", Number(durationMinutes));
  lesson.set("video.thumbnail", req.body.thumbnail || null);
  lesson.set("video.deliveryType", "authenticated");
  lesson.set("video.resourceType", "video");

  lesson.markModified("video");

  console.log(
    "\n========== VIDEO BEFORE MONGODB SAVE =========="
  );

  console.dir(
    {
      lessonId: String(lesson._id),
      video: lesson.video?.toObject?.() || lesson.video,
      isModified: lesson.isModified("video"),
      durationIsModified: lesson.isModified("video.duration"),
    },
    { depth: 5 }
  );

  await lesson.save();

  // ----------------------------------------------------------
  // READ BACK ACTUAL MONGODB VALUE
  // ----------------------------------------------------------

  const savedLesson = await Lesson.findById(lesson._id)
    .select(
      "video.public_id video.url video.format video.duration video.thumbnail video.deliveryType video.resourceType"
    )
    .lean();

  console.log(
    "\n========== VIDEO DATABASE PERSISTENCE CHECK =========="
  );

  console.dir(
    {
      lessonId: String(lesson._id),
      expectedDurationMinutes: durationMinutes,
      expectedDurationSeconds: durationSeconds,
      savedVideo: savedLesson?.video,
      durationMatches:
        Number(savedLesson?.video?.duration) ===
        Number(durationMinutes),
    },
    { depth: 5 }
  );

  // ----------------------------------------------------------
  // DO NOT REPORT SUCCESS IF DATABASE VERIFICATION FAILS
  // ----------------------------------------------------------

  if (
    !savedLesson ||
    savedLesson.video?.public_id !== publicId ||
    !Number.isFinite(Number(savedLesson.video?.duration)) ||
    Number(savedLesson.video.duration) <= 0
  ) {
    throw new Error(
      "Video metadata was uploaded but its duration was not correctly persisted in MongoDB."
    );
  }

  if (
    Number(savedLesson.video.duration) !==
    Number(durationMinutes)
  ) {
    throw new Error(
      `Video duration mismatch. Expected ${durationMinutes} minutes, but MongoDB returned ${savedLesson.video.duration}.`
    );
  }

  console.log(
    "\n========== VIDEO UPLOAD AND DATABASE VERIFICATION SUCCESS =========="
  );

  console.log({
    lessonId: String(savedLesson._id),
    publicId: savedLesson.video.public_id,
    format: savedLesson.video.format,
    durationMinutes: savedLesson.video.duration,
    durationSeconds: Number(savedLesson.video.duration) * 60,
    deliveryType: savedLesson.video.deliveryType,
    resourceType: savedLesson.video.resourceType,
  });

  // ----------------------------------------------------------
  // RETURN VERIFIED DATABASE VALUES
  // ----------------------------------------------------------

  return sendResponse(
    res,
    200,
    "Video uploaded and metadata verified successfully",
    {
      lessonId: savedLesson._id,

      video: {
        public_id: savedLesson.video.public_id,
        format: savedLesson.video.format,
        duration: savedLesson.video.duration,
        durationSeconds:
          Number(savedLesson.video.duration) * 60,
        deliveryType: savedLesson.video.deliveryType,
        resourceType: savedLesson.video.resourceType,
        isAvailable: true,
        uploaded: true,
      },
    }
  );
});

// ============================================================
// UPLOAD RESOURCE
// ============================================================

export const uploadResource = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return sendResponse(res, 400, "Invalid lesson ID");
  }

  if (!req.file) {
    return sendResponse(res, 400, "No resource uploaded");
  }

  const result = await getInstructorLesson(
    id,
    req.user._id
  );

  if (result.error) {
    return sendResponse(
      res,
      result.error.status,
      result.error.message
    );
  }

  const { lesson, course } = result;

  const publicId = getUploadedPublicId(req.file);
  const fileUrl = getUploadedFileUrl(req.file);
  const format = getFileFormat(req.file);

  if (!publicId || !fileUrl || !format) {
    return sendResponse(
      res,
      500,
      "Cloudinary did not return complete resource metadata"
    );
  }

  if (!verifyCloudinaryDelivery(fileUrl, "raw")) {
    return sendResponse(
      res,
      502,
      "Cloudinary resource upload could not be verified as authenticated. The asset must not be marked as protected."
    );
  }

  const requestedType = req.body.type;

  const resourceType = requestedType
    ? requestedType
    : inferResourceType(req.file.originalname);

  if (
    !Object.values(RESOURCE_TYPES).includes(resourceType)
  ) {
    return sendResponse(
      res,
      400,
      "Invalid resource type"
    );
  }

  const resourceName =
    req.body.name?.trim() ||
    req.file.originalname ||
    "Lesson resource";

  const resourceDescription =
    req.body.description?.trim() || null;

  if (resourceName.length > 100) {
    return sendResponse(
      res,
      400,
      "Resource name cannot exceed 100 characters"
    );
  }

  if (
    resourceDescription &&
    resourceDescription.length > 300
  ) {
    return sendResponse(
      res,
      400,
      "Resource description cannot exceed 300 characters"
    );
  }

  const resource = await Resource.create({
    course: course._id,
    lesson: lesson._id,
    uploadedBy: req.user._id,

    name: resourceName,
    description: resourceDescription,

    type: resourceType,

    file: {
      public_id: publicId,
      url: fileUrl,
      size: req.file.size || req.file.bytes || 0,
      format,
      deliveryType: "authenticated",
      resourceType: "raw",
    },

    isPublic: false,
  });

  try {
    const attachmentResult = await Lesson.updateOne(
      {
        _id: lesson._id,
        course: course._id,
      },
      {
        $addToSet: {
          resources: resource._id,
        },
      }
    );

    if (attachmentResult.matchedCount === 0) {
      throw new Error(
        "Lesson no longer exists; resource attachment failed"
      );
    }
  } catch (error) {
    await Resource.deleteOne({
      _id: resource._id,
    });

    throw error;
  }

  return sendResponse(
    res,
    201,
    "Resource uploaded and delivery configuration verified",
    {
      resource: {
        _id: resource._id,
        course: resource.course,
        lesson: resource.lesson,
        name: resource.name,
        description: resource.description,
        type: resource.type,

        file: {
          size: resource.file.size,
          format: resource.file.format,
          deliveryType: resource.file.deliveryType,
          resourceType: resource.file.resourceType,
        },

        isPublic: resource.isPublic,
      },
    }
  );
});
