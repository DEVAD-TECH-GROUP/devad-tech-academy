
import mongoose from "mongoose";

import Lesson from "../../models/course/Lesson.js";
import Module from "../../models/course/Module.js";
import Course from "../../models/course/Course.js";
import Resource from "../../models/course/Resource.js";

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


// CloudinaryStorage exposes filename as the public_id.
const getUploadedPublicId = (file) =>
  file?.public_id || file?.filename || null;


const getUploadedFileUrl = (file) =>
  file?.path || file?.secure_url || file?.url || null;


const getFileFormat = (file) => {
  if (file?.format) {
    return file.format.toLowerCase();
  }

  const filename = file?.originalname || "";

  return filename.includes(".")
    ? filename.split(".").pop().toLowerCase()
    : null;
};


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
// GET LESSONS
// ============================================================

export const getLessons = asyncHandler(async (req, res) => {
  const { moduleId } = req.params;

  if (!isValidObjectId(moduleId)) {
    return sendResponse(res, 400, "Invalid module ID");
  }

  const module = await Module.findById(moduleId);

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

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

  const module = await Module.findById(moduleId);

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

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

  const module = await Module.findById(moduleId);

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const lessonCount = await Lesson.countDocuments({
    module: moduleId,
  });

  const {
    duration,
    ...lessonData
  } = value;

  const lesson = await Lesson.create({
    ...lessonData,

    module: moduleId,
    course: course._id,

    order:
      value.order !== undefined
        ? value.order
        : lessonCount,

    video: {
      duration:
        duration !== undefined
          ? Number(duration)
          : 0,
    },
  });

  await Module.updateOne(
    { _id: moduleId },
    {
      $inc: {
        totalLessons: 1,
      },
    }
  );

  await Course.updateOne(
    { _id: course._id },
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

  const module = await Module.findById(moduleId);

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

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

  if (duration !== undefined) {
    const existingVideo =
      lesson.video?.toObject?.() ||
      lesson.video ||
      {};

    lesson.video = {
      ...existingVideo,
      duration: Number(duration),
    };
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

  const module = await Module.findById(moduleId);

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const course = await Course.findOne({
    _id: module.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const lesson = await Lesson.findOne({
    _id: id,
    module: moduleId,
    course: course._id,
  });

  if (!lesson) {
    return sendResponse(res, 404, "Lesson not found");
  }

  // Delete resource records associated with this lesson.
  await Resource.deleteMany({
    lesson: lesson._id,
  });

  await Lesson.deleteOne({
    _id: lesson._id,
  });

  // Decrement module counter without allowing negative values.
  await Module.updateOne(
    { _id: moduleId },
    [
      {
        $set: {
          totalLessons: {
            $max: [
              0,
              {
                $subtract: [
                  { $ifNull: ["$totalLessons", 0] },
                  1,
                ],
              },
            ],
          },
        },
      },
    ]
  );

  // Decrement course counter without allowing negative values.
  await Course.updateOne(
    { _id: course._id },
    [
      {
        $set: {
          totalLessons: {
            $max: [
              0,
              {
                $subtract: [
                  { $ifNull: ["$totalLessons", 0] },
                  1,
                ],
              },
            ],
          },
        },
      },
    ]
  );

  return sendResponse(
    res,
    200,
    "Lesson and its resources deleted successfully"
  );
});

// ============================================================
// UPLOAD VIDEO
// ============================================================


export const uploadVideo = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return sendResponse(res, 400, "Invalid lesson ID");
  }

  if (!req.file) {
    return sendResponse(res, 400, "No video uploaded");
  }

  const lesson = await Lesson.findById(id);

  if (!lesson) {
    return sendResponse(res, 404, "Lesson not found");
  }

  const course = await Course.findOne({
    _id: lesson.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const publicId = getUploadedPublicId(req.file);
  const videoUrl = getUploadedFileUrl(req.file);
  const format = getFileFormat(req.file);

  if (!publicId || !videoUrl || !format) {
    return sendResponse(
      res,
      500,
      "Cloudinary did not return complete video metadata"
    );
  }

  if (
    req.file.resource_type &&
    req.file.resource_type !== "video"
  ) {
    return sendResponse(
      res,
      400,
      "Uploaded asset is not a video"
    );
  }

  const duration = Number(req.body.duration || 0);

  if (!Number.isFinite(duration) || duration < 0) {
    return sendResponse(
      res,
      400,
      "Video duration must be a valid non-negative number"
    );
  }

  lesson.video = {
    public_id: publicId,
    url: videoUrl,
    format,
    duration,
    thumbnail: req.body.thumbnail || null,
    deliveryType: "authenticated",
    resourceType: "video",
  };

  await lesson.save();

  return sendResponse(
    res,
    200,
    "Video uploaded successfully",
    {
      lesson,
      video: {
        public_id: publicId,
        format,
        duration,
        deliveryType: "authenticated",
        resourceType: "video",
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

  const lesson = await Lesson.findById(id);

  if (!lesson) {
    return sendResponse(res, 404, "Lesson not found");
  }

  const course = await Course.findOne({
    _id: lesson.course,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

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

  if (
    req.file.resource_type &&
    req.file.resource_type !== "raw"
  ) {
    return sendResponse(
      res,
      400,
      "Uploaded asset is not a raw resource"
    );
  }

  const requestedType = req.body.type;

  const resourceType = requestedType
    ? requestedType
    : inferResourceType(req.file.originalname);

  if (!Object.values(RESOURCE_TYPES).includes(resourceType)) {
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

  await Lesson.updateOne(
    { _id: lesson._id },
    {
      $addToSet: {
        resources: resource._id,
      },
    }
  );

  return sendResponse(
    res,
    201,
    "Resource uploaded successfully",
    resource
  );
});
