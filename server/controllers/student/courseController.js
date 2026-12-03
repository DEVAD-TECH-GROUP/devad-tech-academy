
import Course from "../../models/course/Course.js";
import Module from "../../models/course/Module.js";
import Enrollment from "../../models/learning/Enrollment.js";
import Student from "../../models/user/Student.js";

import paginate from "../../utils/pagination.js";
import sendResponse from "../../utils/sendResponse.js";

import asyncHandler from "../../middlewares/error/asyncHandler.js";

import {
  createNotification,
} from "../../services/notification/inAppService.js";

import {
  NOTIFICATION_TYPES,
  EMAIL_SUBJECTS,
} from "../../utils/constants.js";

import sendEmail from "../../services/email/emailService.js";
import enrollmentConfirmTemplate from "../../templates/email/enrollmentConfirm.js";

// ------------------------------------------------------------
// SHARED COURSE POPULATION
// ------------------------------------------------------------

const STUDENT_COURSE_POPULATE = [
  {
    path: "instructor",
    select: "firstName lastName avatar headline bio",
  },
  {
    path: "category",
    select: "name",
  },
  {
    path: "thumbnail",
    select: "title description image isActive",
  },
];

// ------------------------------------------------------------
// BROWSE PUBLISHED COURSES
// ------------------------------------------------------------

export const browseCourses = asyncHandler(async (req, res) => {
  const {
    page,
    limit,
    category,
    level,
    search,
    sort,
  } = req.query;

  const query = {
    status: "published",
  };

  if (category) {
    query.category = category;
  }

  if (level) {
    query.level = level;
  }

  if (search) {
    query.title = {
      $regex: search,
      $options: "i",
    };
  }

  const sortOptions = {
    popular: {
      totalStudents: -1,
    },
    rating: {
      averageRating: -1,
    },
    newest: {
      createdAt: -1,
    },
    price: {
      price: 1,
    },
  };

  const result = await paginate(Course, query, {
    page,
    limit,
    populate: STUDENT_COURSE_POPULATE,
    sort: sortOptions[sort] || {
      createdAt: -1,
    },
  });

  return sendResponse(
    res,
    200,
    "Courses retrieved",
    result
  );
});

// ------------------------------------------------------------
// GET ENROLLED COURSES
// ------------------------------------------------------------

export const getEnrolledCourses = asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({
    student: req.user._id,
    status: "active",
  })
    .populate({
      path: "course",
      populate: STUDENT_COURSE_POPULATE,
    })
    .sort({
      lastAccessedAt: -1,
    });

  return sendResponse(
    res,
    200,
    "Enrolled courses retrieved",
    enrollments
  );
});

// ------------------------------------------------------------
// GET COMPLETED COURSES
// ------------------------------------------------------------

export const getCompletedCourses = asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({
    student: req.user._id,
    isCompleted: true,
  })
    .populate({
      path: "course",
      populate: STUDENT_COURSE_POPULATE,
    })
    .sort({
      completedAt: -1,
    });

  return sendResponse(
    res,
    200,
    "Completed courses retrieved",
    enrollments
  );
});

// ------------------------------------------------------------
// GET WISHLIST
// ------------------------------------------------------------

export const getWishlist = asyncHandler(async (req, res) => {
  const student = await Student.findOne({
    user: req.user._id,
  }).populate({
    path: "wishlist",
    populate: STUDENT_COURSE_POPULATE,
  });

  return sendResponse(
    res,
    200,
    "Wishlist retrieved",
    student?.wishlist || []
  );
});

// ------------------------------------------------------------
// GET COURSE DETAILS
// ------------------------------------------------------------

export const getCourse = asyncHandler(async (req, res) => {
  const course = await Course.findById(req.params.id)
    .populate(
      "instructor",
      "firstName lastName avatar bio headline"
    )
    .populate("category", "name")
    .populate(
      "thumbnail",
      "title description image isActive"
    );

  if (!course) {
    return sendResponse(
      res,
      404,
      "Course not found"
    );
  }

  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: req.params.id,
  });

  return sendResponse(
    res,
    200,
    "Course retrieved",
    {
      course,
      isEnrolled: !!enrollment,
      enrollment,
    }
  );
});

// ------------------------------------------------------------
// FREE COURSE ENROLLMENT
// Paid courses must use the Paystack payment controller.
// ------------------------------------------------------------

export const enrollCourse = asyncHandler(async (req, res) => {
  const course = await Course.findById(req.params.id)
    .populate(
      "instructor",
      "firstName lastName"
    );

  if (!course) {
    return sendResponse(
      res,
      404,
      "Course not found"
    );
  }

  if (course.status !== "published") {
    return sendResponse(
      res,
      400,
      "This course is not available for enrollment."
    );
  }

  // This endpoint is exclusively for free courses.
  // Paid courses must use the Paystack payment flow.
  if (
    !course.isFree ||
    Number(course.price) !== 0
  ) {
    return sendResponse(
      res,
      400,
      "This is a paid course. Please use the payment enrollment process."
    );
  }

  const existing = await Enrollment.findOne({
    student: req.user._id,
    course: course._id,
  });

  if (existing) {
    return sendResponse(
      res,
      409,
      "You already have an enrollment record for this course.",
      {
        enrollment: existing,
      }
    );
  }

  const student = await Student.findOne({
    user: req.user._id,
  });

  if (!student) {
    return sendResponse(
      res,
      404,
      "Student account not found."
    );
  }

  // Free courses do not have installment stages.
  const modules = await Module.find({
    course: course._id,
    isPublished: true,
  })
    .sort({
      order: 1,
      createdAt: 1,
    })
    .select("_id title order accessStage");

  if (!modules.length) {
    return sendResponse(
      res,
      400,
      "This course has no published modules available for enrollment."
    );
  }

  // All modules in a free course must belong to stage 1.
  const invalidModule = modules.find(
    (module) =>
      !Number.isInteger(module.accessStage) ||
      module.accessStage !== 1
  );

  if (invalidModule) {
    return sendResponse(
      res,
      400,
      `Module "${invalidModule.title}" has an invalid access stage for a free course.`
    );
  }

  const now = new Date();

  const enrollmentData = {
    student: req.user._id,
    course: course._id,

    status: "active",
    paymentMode: "free",
    paymentStatus: "paid",

    priceSnapshot: {
      currency: "NGN",
      originalPrice: 0,
      courseDiscount: 0,
      referralDiscount: 0,
      couponDiscount: 0,
      finalPrice: 0,
    },

    coupon: null,
    couponCodeSnapshot: null,

    installmentPlan: {
      enabled: false,
      totalInstallments: 1,
      installmentAmount: 0,

      paidInstallments: 0,
      paidAmount: 0,
      remainingAmount: 0,
      fullyPaidAt: now,

      installments: [],
    },

    curriculumSnapshot: {
      version: 1,
      capturedAt: now,

      modules: modules.map((module) => ({
        module: module._id,
        title: module.title,
        order: module.order,
        accessStage: 1,
      })),
    },

    courseAccess: {
      totalStages: 1,
      unlockedStages: 1,
      unlockedPercentage: 100,
      hasFullAccess: true,

      accessRevoked: false,
      accessRevokedAt: null,
      accessRevocationReason: null,
    },

    statisticsCountedAt: now,
    enrolledAt: now,
  };

  let enrollment;

  try {
    enrollment = await Enrollment.create(enrollmentData);
  } catch (error) {
    // Protect against simultaneous enrollment requests.
    if (error?.code === 11000) {
      const duplicate = await Enrollment.findOne({
        student: req.user._id,
        course: course._id,
      });

      return sendResponse(
        res,
        409,
        "You already have an enrollment record for this course.",
        {
          enrollment: duplicate,
        }
      );
    }

    throw error;
  }

  // Update enrollment statistics after successfully
  // creating the enrollment.
  try {
    await Promise.all([
      Course.updateOne(
        {
          _id: course._id,
        },
        {
          $inc: {
            totalStudents: 1,
          },
        }
      ),

      Student.updateOne(
        {
          _id: student._id,
        },
        {
          $inc: {
            totalCoursesEnrolled: 1,
          },
        }
      ),
    ]);
  } catch (statisticsError) {
    console.error(
      "Free enrollment statistics update failed:",
      statisticsError.message
    );
  }

  // Notifications must not undo a valid enrollment.
  try {
    await createNotification({
      recipientId: req.user._id,
      type: NOTIFICATION_TYPES.COURSE,
      title: "Enrolled! 🎉",
      message: `You've enrolled in "${course.title}"`,
      actionUrl: `/courses/${course._id}`,
    });
  } catch (notificationError) {
    console.error(
      "Free enrollment notification failed:",
      notificationError.message
    );
  }

  // Send enrollment confirmation email.
  try {
    await sendEmail({
      to: req.user.email,
      subject: EMAIL_SUBJECTS.ENROLLMENT_CONFIRM,
      htmlContent: enrollmentConfirmTemplate({
        firstName: req.user.firstName,
        courseName: course.title,
        instructorName: course.instructor
          ? `${course.instructor.firstName || ""} ${
              course.instructor.lastName || ""
            }`.trim()
          : "DEVAD Academy",
        courseUrl: `${process.env.CLIENT_URL}/courses/${course._id}`,
      }),
    });
  } catch (emailError) {
    console.error(
      "Free enrollment confirmation email failed:",
      emailError.message
    );
  }

  return sendResponse(
    res,
    201,
    "Enrolled successfully.",
    {
      enrollment,
    }
  );
});

// ------------------------------------------------------------
// ADD TO WISHLIST
// ------------------------------------------------------------

export const addToWishlist = asyncHandler(async (req, res) => {
  const course = await Course.findById(req.params.id);

  if (!course) {
    return sendResponse(
      res,
      404,
      "Course not found"
    );
  }

  await Student.findOneAndUpdate(
    {
      user: req.user._id,
    },
    {
      $addToSet: {
        wishlist: course._id,
      },
    },
    {
      new: true,
    }
  );

  return sendResponse(
    res,
    200,
    "Added to wishlist"
  );
});

// ------------------------------------------------------------
// REMOVE FROM WISHLIST
// ------------------------------------------------------------

export const removeFromWishlist = asyncHandler(async (req, res) => {
  await Student.findOneAndUpdate(
    {
      user: req.user._id,
    },
    {
      $pull: {
        wishlist: req.params.id,
      },
    },
    {
      new: true,
    }
  );

  return sendResponse(
    res,
    200,
    "Removed from wishlist"
  );
});
