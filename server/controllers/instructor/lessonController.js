
import mongoose from "mongoose";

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


/**
 * Verify the actual Cloudinary delivery URL.
 *
 * Expected URL structure:
 * /video/authenticated/upload/...
 * /raw/authenticated/upload/...
 *
 * Do not trust database metadata or req.file.resource_type
 * as proof that an asset is protected.
 */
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

    // Must use authenticated delivery.
    if (
      segments[resourceIndex + 1] !== "authenticated"
    ) {
      return false;
    }

    // Authenticated Cloudinary delivery URLs contain
    // a signed delivery component.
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


const getInstructorCourse = async (moduleId, instructorId) => {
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


const getInstructorLesson = async (lessonId, instructorId) => {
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

  const { course } = result;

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

  if (duration !== undefined) {
    lesson.video = {
      ...(lesson.video?.toObject?.() || lesson.video || {}),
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

// ============================================================
// DELETE LESSON
// ============================================================

export const deleteLesson = asyncHandler(async (req, res) => {
  const { moduleId, id } = req.params;

  // ----------------------------------------------------------
  // VALIDATE IDS
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // VERIFY INSTRUCTOR OWNERSHIP
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // FIND LESSON
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // PROTECT HISTORICAL LEARNING RECORDS
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // DELETE ASSOCIATED RESOURCE RECORDS
  // ----------------------------------------------------------

  await Resource.deleteMany({
    lesson: lesson._id,
  });

  // ----------------------------------------------------------
  // DELETE LESSON
  // ----------------------------------------------------------

  await Lesson.deleteOne({
    _id: lesson._id,
  });

  // ----------------------------------------------------------
  // DECREMENT MODULE LESSON COUNTER SAFELY
  // ----------------------------------------------------------

  await Module.updateOne(
    {
      _id: moduleId,
      totalLessons: { $gt: 0 },
    },
    {
      $inc: {
        totalLessons: -1,
      },
    }
  );

  // ----------------------------------------------------------
  // DECREMENT COURSE LESSON COUNTER SAFELY
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // SUCCESS RESPONSE
  // ----------------------------------------------------------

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
  const format = getFileFormat(req.file);

  if (!publicId || !videoUrl || !format) {
    return sendResponse(
      res,
      500,
      "Cloudinary did not return complete video metadata"
    );
  }

  // Verify actual Cloudinary URL delivery configuration.
  if (
    !verifyCloudinaryDelivery(videoUrl, "video")
  ) {
    return sendResponse(
      res,
      502,
      "Cloudinary video upload could not be verified as authenticated. The asset must not be marked as protected."
    );
  }

  const duration = Number(req.body.duration ?? 0);

  if (
    !Number.isFinite(duration) ||
    duration < 0
  ) {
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
    "Video uploaded and delivery configuration verified",
    {
      lessonId: lesson._id,
      video: {
        format,
        duration,
        deliveryType: "authenticated",
        resourceType: "video",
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

  // Verify actual Cloudinary URL delivery configuration.
  if (
    !verifyCloudinaryDelivery(fileUrl, "raw")
  ) {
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
    await Lesson.updateOne(
      { _id: lesson._id },
      {
        $addToSet: {
          resources: resource._id,
        },
      }
    );
  } catch (error) {
    // Avoid leaving a resource database record unattached
    // if the lesson reference update fails.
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
