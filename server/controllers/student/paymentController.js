
import crypto from "node:crypto";
import mongoose from "mongoose";

import Payment from "../../models/payment/Payment.js";
import Coupon from "../../models/payment/Coupon.js";

import Course from "../../models/course/Course.js";
import Module from "../../models/course/Module.js";
import Enrollment from "../../models/learning/Enrollment.js";

import Student from "../../models/user/Student.js";
import User from "../../models/user/User.js";

import asyncHandler from "../../middlewares/error/asyncHandler.js";
import sendResponse from "../../utils/sendResponse.js";

import {
  initializePayment,
  verifyPayment,
} from "../../services/payment/paystackService.js";

import { formatNaira } from "../../utils/formatCurrency.js";

import {
  PAYMENT_STATUS,
  PAYMENT_TYPES,
  PAYSTACK,
  EMAIL_SUBJECTS,
} from "../../utils/constants.js";

import sendEmail from "../../services/email/emailService.js";
import paymentReceiptTemplate from "../../templates/email/paymentReceipt.js";

// ============================================================
// HELPERS
// ============================================================

const roundMoney = (amount) =>
  Math.round((Number(amount) + Number.EPSILON) * 100) / 100;

const generatePaymentReference = () =>
  `DEVAD-${Date.now()}-${crypto.randomUUID()
    .replace(/-/g, "")
    .slice(0, 12)
    .toUpperCase()}`;

const generatePaymentInvoiceId = () =>
  `INV-${Date.now()}-${crypto.randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase()}`;

const isDuplicateKeyError = (error) =>
  error?.code === 11000;

const getStudentAccount = async (userId) => {
  const [student, user] = await Promise.all([
    Student.findOne({ user: userId }),
    User.findById(userId).select("firstName lastName email"),
  ]);

  if (!student || !user) return null;

  return { student, user };
};

const getEffectiveCoursePrice = (course) => {
  const now = new Date();

  const hasActiveDiscount =
    Number(course.discountPrice) > 0 &&
    (!course.discountExpiry ||
      new Date(course.discountExpiry) > now);

  return roundMoney(
    hasActiveDiscount ? course.discountPrice : course.price
  );
};

const getInstallmentAmount = (
  totalAmount,
  totalInstallments,
  installmentNumber
) => {
  const regularAmount = roundMoney(
    totalAmount / totalInstallments
  );

  if (installmentNumber === totalInstallments) {
    return roundMoney(
      totalAmount -
        regularAmount * (totalInstallments - 1)
    );
  }

  return regularAmount;
};

// ============================================================
// COUPON VALIDATION
// ============================================================

const validateCoupon = async ({
  couponCode,
  course,
  userId,
  coursePrice,
}) => {
  if (!couponCode) {
    return {
      coupon: null,
      discount: 0,
      finalPrice: roundMoney(coursePrice),
    };
  }

  const code = String(couponCode).trim().toUpperCase();

  if (!code) {
    throw new Error("Invalid coupon code.");
  }

  const coupon = await Coupon.findOne({ code });

  if (!coupon) {
    throw new Error("Invalid coupon code.");
  }

  const now = new Date();

  if (!coupon.isActive) {
    throw new Error("This coupon is no longer active.");
  }

  if (
    new Date(coupon.validFrom) > now ||
    new Date(coupon.validUntil) < now
  ) {
    throw new Error("This coupon is outside its validity period.");
  }

  if (!["all", "course"].includes(coupon.applicableTo)) {
    throw new Error(
      "This coupon cannot be used for course payments."
    );
  }

  if (
    coupon.applicableCourses?.length &&
    !coupon.applicableCourses.some(
      (id) => id.toString() === course._id.toString()
    )
  ) {
    throw new Error(
      "This coupon is not applicable to this course."
    );
  }

  if (coupon.currency !== PAYSTACK.CURRENCY) {
    throw new Error(
      "This coupon uses an unsupported currency."
    );
  }

  if (coursePrice < Number(coupon.minimumAmount || 0)) {
    throw new Error(
      `This coupon requires a minimum purchase of ${formatNaira(
        coupon.minimumAmount
      )}.`
    );
  }

  if (
    coupon.maxUsage !== null &&
    coupon.maxUsage !== undefined &&
    Number(coupon.totalUsed) >= Number(coupon.maxUsage)
  ) {
    throw new Error(
      "This coupon has reached its usage limit."
    );
  }

  const userRedemptions = (coupon.redemptions || []).filter(
    (entry) =>
      entry.user?.toString() === userId.toString()
  );

  const legacyUsed = (coupon.usedBy || []).some(
    (entry) =>
      entry.user?.toString() === userId.toString()
  );

  const usageCount = Math.max(
    userRedemptions.length,
    legacyUsed ? 1 : 0
  );

  if (usageCount >= Number(coupon.maxUsagePerUser || 1)) {
    throw new Error(
      "You have reached this coupon's usage limit."
    );
  }

  let discount = 0;

  if (coupon.discountType === "percentage") {
    discount =
      coursePrice *
      (Number(coupon.discountValue) / 100);
  } else {
    discount = Number(coupon.discountValue);
  }

  if (
    coupon.maxDiscount !== null &&
    coupon.maxDiscount !== undefined
  ) {
    discount = Math.min(
      discount,
      Number(coupon.maxDiscount)
    );
  }

  discount = roundMoney(
    Math.min(Math.max(discount, 0), coursePrice)
  );

  return {
    coupon,
    discount,
    finalPrice: roundMoney(coursePrice - discount),
  };
};

// ============================================================
// CURRICULUM SNAPSHOT
// ============================================================

const buildCurriculumSnapshot = async (
  course,
  totalStages
) => {
  const modules = await Module.find({
    course: course._id,
    isPublished: true,
  })
    .sort({ order: 1, createdAt: 1 })
    .select("_id title order accessStage");

  if (!modules.length) {
    throw new Error(
      "This course has no published modules available for enrollment."
    );
  }

  for (const module of modules) {
    if (
      !Number.isInteger(module.accessStage) ||
      module.accessStage < 1 ||
      module.accessStage > totalStages
    ) {
      throw new Error(
        `Module "${module.title}" has an invalid access stage. Please contact the academy.`
      );
    }
  }

  if (totalStages > 1) {
    const stages = new Set(
      modules.map((module) => module.accessStage)
    );

    for (
      let stage = 1;
      stage <= totalStages;
      stage += 1
    ) {
      if (!stages.has(stage)) {
        throw new Error(
          `Course curriculum is missing modules for installment stage ${stage}.`
        );
      }
    }
  }

  return {
    version: 1,
    capturedAt: new Date(),
    modules: modules.map((module) => ({
      module: module._id,
      title: module.title,
      order: module.order,
      accessStage: module.accessStage,
    })),
  };
};

// ============================================================
// BUILD CHECKOUT SNAPSHOT
//
// Does not create an enrollment.
// ============================================================

const buildCheckoutSnapshot = async ({
  course,
  studentId,
  paymentMode,
  couponCode,
}) => {
  const isInstallment = paymentMode === "installments";

  if (isInstallment && !course.installments?.enabled) {
    throw new Error(
      "Installment payment is not available for this course."
    );
  }

  const totalStages = course.installments?.enabled
    ? Number(course.installments.count)
    : 1;

  if (
    !Number.isInteger(totalStages) ||
    totalStages < 1 ||
    (course.installments?.enabled && totalStages < 2)
  ) {
    throw new Error(
      "The course installment configuration is invalid."
    );
  }

  const curriculumSnapshot =
    await buildCurriculumSnapshot(course, totalStages);

  const effectivePrice = getEffectiveCoursePrice(course);

  const couponResult = await validateCoupon({
    couponCode,
    course,
    userId: studentId,
    coursePrice: effectivePrice,
  });

  const originalPrice = roundMoney(
    Number(course.price)
  );

  const courseDiscount = roundMoney(
    originalPrice - effectivePrice
  );

  return {
    paymentMode,

    priceSnapshot: {
      currency: PAYSTACK.CURRENCY,
      originalPrice,
      courseDiscount,
      referralDiscount: 0,
      couponDiscount: couponResult.discount,
      finalPrice: couponResult.finalPrice,
    },

    coupon: couponResult.coupon?._id || null,

    couponCodeSnapshot:
      couponResult.coupon?.code || null,

    installmentPlan: {
      enabled: isInstallment,

      totalInstallments: isInstallment
        ? totalStages
        : 1,

      installmentAmount: isInstallment
        ? getInstallmentAmount(
            couponResult.finalPrice,
            totalStages,
            1
          )
        : 0,

      interval: isInstallment
        ? course.installments.interval
        : "monthly",

      installments: isInstallment
        ? Array.from(
            { length: totalStages },
            (_, index) => ({
              installmentNumber: index + 1,
              amount: getInstallmentAmount(
                couponResult.finalPrice,
                totalStages,
                index + 1
              ),
            })
          )
        : [],
    },

    curriculumSnapshot,

    courseAccess: {
      totalStages,
    },
  };
};

// ============================================================
// GET CHECKOUT SNAPSHOT
// ============================================================

const getCheckoutSnapshot = async ({
  course,
  studentId,
  paymentMode,
  couponCode,
}) => {
  const enrollment = await Enrollment.findOne({
    student: studentId,
    course: course._id,
  });

  if (!enrollment) {
    const snapshot = await buildCheckoutSnapshot({
      course,
      studentId,
      paymentMode,
      couponCode,
    });

    return {
      enrollment: null,
      snapshot,
    };
  }

  if (
    ["paid", "partially_refunded", "refunded"].includes(
      enrollment.paymentStatus
    )
  ) {
    throw new Error(
      "You already have a payment record for this course."
    );
  }

  if (enrollment.courseAccess?.accessRevoked) {
    throw new Error(
      "Access to this enrollment has been revoked. Please contact support."
    );
  }

  if (enrollment.paymentMode !== paymentMode) {
    throw new Error(
      "You already started enrollment using a different payment option."
    );
  }

  const requestedCouponCode = couponCode
    ? String(couponCode).trim().toUpperCase()
    : null;

  const savedCouponCode =
    enrollment.couponCodeSnapshot || null;

  if (
    requestedCouponCode &&
    requestedCouponCode !== savedCouponCode
  ) {
    throw new Error(
      "A coupon cannot be changed after enrollment has been started."
    );
  }

  if (requestedCouponCode && !savedCouponCode) {
    throw new Error(
      "A coupon cannot be added after enrollment has been started."
    );
  }

  if (
    !enrollment.priceSnapshot ||
    !enrollment.curriculumSnapshot ||
    !enrollment.installmentPlan
  ) {
    throw new Error(
      "The existing enrollment payment information is incomplete. Please contact support."
    );
  }

  return {
    enrollment,

    snapshot: {
      paymentMode: enrollment.paymentMode,
      priceSnapshot: enrollment.priceSnapshot,
      coupon: enrollment.coupon || null,
      couponCodeSnapshot:
        enrollment.couponCodeSnapshot || null,
      installmentPlan: enrollment.installmentPlan,
      curriculumSnapshot: enrollment.curriculumSnapshot,
      courseAccess: enrollment.courseAccess,
    },
  };
};

// ============================================================
// PENDING PAYMENT HELPERS
// ============================================================

const buildPendingPaymentQuery = ({
  studentId,
  courseId,
  isInstallment,
  installmentNumber,
}) => ({
  student: studentId,
  course: courseId,
  type: PAYMENT_TYPES.COURSE,
  status: PAYMENT_STATUS.PENDING,
  isInstallment,
  installmentNumber,
});

const reusePendingPayment = (payment) => {
  if (!payment?.metadata?.authorizationUrl) {
    return null;
  }

  return {
    authorizationUrl:
      payment.metadata.authorizationUrl,
    accessCode:
      payment.metadata.accessCode || null,
    reference: payment.gatewayReference,
    paymentId: payment._id,
    invoiceId: payment.invoiceId,
    amount: payment.finalAmount,
    currency: payment.currency,
    paymentMode: payment.metadata.paymentMode,
    installmentNumber: payment.installmentNumber,
    totalInstallments: payment.totalInstallments,
  };
};

// ============================================================
// INITIALIZE COURSE PAYMENT
// POST /payments/courses/:courseId/initialize
// ============================================================

export const initializeCoursePayment = asyncHandler(
  async (req, res) => {
    const { courseId } = req.params;

    const {
      paymentMode = "full",
      couponCode,
    } = req.body;

    if (!mongoose.isValidObjectId(courseId)) {
      return sendResponse(
        res,
        400,
        "Invalid course ID."
      );
    }

    if (!["full", "installments"].includes(paymentMode)) {
      return sendResponse(
        res,
        400,
        "Invalid payment option."
      );
    }

    const course = await Course.findById(courseId);

    if (!course) {
      return sendResponse(
        res,
        404,
        "Course not found."
      );
    }

    if (course.status !== "published") {
      return sendResponse(
        res,
        400,
        "This course is not available for enrollment."
      );
    }

    if (course.isFree || Number(course.price) <= 0) {
      return sendResponse(
        res,
        400,
        "This is a free course. Use the free enrollment option."
      );
    }

    if (
      paymentMode === "installments" &&
      !course.installments?.enabled
    ) {
      return sendResponse(
        res,
        400,
        "Installment payment is not available for this course."
      );
    }

    const account = await getStudentAccount(req.user._id);

    if (!account) {
      return sendResponse(
        res,
        404,
        "Student account not found."
      );
    }

    const { user } = account;

    let checkout;

    try {
      checkout = await getCheckoutSnapshot({
        course,
        studentId: user._id,
        paymentMode,
        couponCode,
      });
    } catch (error) {
      return sendResponse(
        res,
        400,
        error.message
      );
    }

    const { enrollment, snapshot } = checkout;

    const isInstallment =
      paymentMode === "installments";

    const originalPrice = roundMoney(
      snapshot.priceSnapshot.originalPrice
    );

    const finalCoursePrice = roundMoney(
      snapshot.priceSnapshot.finalPrice
    );

    if (
      !Number.isFinite(originalPrice) ||
      originalPrice <= 0 ||
      !Number.isFinite(finalCoursePrice) ||
      finalCoursePrice <= 0 ||
      finalCoursePrice > originalPrice
    ) {
      return sendResponse(
        res,
        400,
        "The course price information is invalid. Please contact support."
      );
    }

    // --------------------------------------------------------
    // DETERMINE INSTALLMENT NUMBER
    // --------------------------------------------------------

    let installmentNumber = null;
    let totalInstallments = null;

    if (isInstallment) {
      totalInstallments = Number(
        snapshot.installmentPlan.totalInstallments
      );

      const paidInstallments = Number(
        enrollment?.installmentPlan?.paidInstallments ?? 0
      );

      if (
        !Number.isInteger(totalInstallments) ||
        totalInstallments < 2 ||
        !Number.isInteger(paidInstallments) ||
        paidInstallments < 0 ||
        paidInstallments >= totalInstallments
      ) {
        return sendResponse(
          res,
          400,
          "The installment information is invalid. Please contact support."
        );
      }

      installmentNumber = paidInstallments + 1;

      if (enrollment) {
        const installmentRecord =
          enrollment.installmentPlan.installments?.find(
            (item) =>
              Number(item.installmentNumber) ===
              installmentNumber
          );

        if (
          !installmentRecord ||
          !["pending", "overdue"].includes(
            installmentRecord.status
          )
        ) {
          return sendResponse(
            res,
            400,
            "The next installment record is missing or invalid. Please contact support."
          );
        }

        if (
          Number(enrollment.courseAccess?.totalStages) !==
          totalInstallments
        ) {
          return sendResponse(
            res,
            400,
            "The enrollment access configuration is inconsistent."
          );
        }
      }
    }

    // --------------------------------------------------------
    // FIND AND REUSE EXISTING PENDING PAYMENT
    // --------------------------------------------------------

    const pendingQuery = buildPendingPaymentQuery({
      studentId: user._id,
      courseId: course._id,
      isInstallment,
      installmentNumber,
    });

    const existingPendingPayment =
      await Payment.findOne(pendingQuery).sort({
        createdAt: -1,
      });

    if (existingPendingPayment) {
      const reusable = reusePendingPayment(
        existingPendingPayment
      );

      if (reusable) {
        return sendResponse(
          res,
          200,
          "A payment is already awaiting completion.",
          reusable
        );
      }

      // An incomplete initialization must not block retries.
      existingPendingPayment.status =
        PAYMENT_STATUS.FAILED;

      existingPendingPayment.failureReason =
        "Previous payment initialization did not complete. A new attempt was started.";

      await existingPendingPayment.save();
    }

    // --------------------------------------------------------
    // CALCULATE PAYMENT AMOUNT
    // --------------------------------------------------------

    let amount;
    let finalAmount;

    if (isInstallment) {
      amount = getInstallmentAmount(
        originalPrice,
        totalInstallments,
        installmentNumber
      );

      finalAmount = getInstallmentAmount(
        finalCoursePrice,
        totalInstallments,
        installmentNumber
      );
    } else {
      amount = originalPrice;
      finalAmount = finalCoursePrice;
    }

    amount = roundMoney(amount);
    finalAmount = roundMoney(finalAmount);

    const discountAmount = roundMoney(
      amount - finalAmount
    );

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !Number.isFinite(finalAmount) ||
      finalAmount <= 0 ||
      discountAmount < 0
    ) {
      return sendResponse(
        res,
        400,
        "Invalid payment amount."
      );
    }

    const reference = generatePaymentReference();
    const invoiceId = generatePaymentInvoiceId();

    // --------------------------------------------------------
    // CREATE PENDING PAYMENT
    //
    // A first paid checkout deliberately has enrollment:null.
    // --------------------------------------------------------

    let payment;

    try {
      payment = await Payment.create({
        student: user._id,
        course: course._id,
        enrollment: enrollment?._id || null,

        coupon: snapshot.coupon || null,

        type: PAYMENT_TYPES.COURSE,

        amount,
        finalAmount,
        discountAmount,

        currency: PAYSTACK.CURRENCY,

        isInstallment,
        installmentNumber,
        totalInstallments,

        gateway: "paystack",
        gatewayReference: reference,
        idempotencyKey: crypto.randomUUID(),
        invoiceId,

        status: PAYMENT_STATUS.PENDING,

        metadata: {
          courseTitle: course.title,
          paymentMode,
          installmentNumber,
          totalInstallments,

          checkoutSnapshot: {
            paymentMode: snapshot.paymentMode,
            priceSnapshot: snapshot.priceSnapshot,
            coupon: snapshot.coupon,
            couponCodeSnapshot:
              snapshot.couponCodeSnapshot,
            installmentPlan: snapshot.installmentPlan,
            curriculumSnapshot:
              snapshot.curriculumSnapshot,
            courseAccess: snapshot.courseAccess,
          },

          authorizationUrl: null,
          accessCode: null,
          receiptEmailSent: false,
          receiptEmailClaimedAt: null,
        },
      });
    } catch (error) {
      // Another request may have created the pending payment
      // between our lookup and this insert.
      if (isDuplicateKeyError(error)) {
        const duplicatePayment =
          await Payment.findOne(pendingQuery).sort({
            createdAt: -1,
          });

        const reusable = reusePendingPayment(
          duplicatePayment
        );

        if (reusable) {
          return sendResponse(
            res,
            200,
            "A payment is already awaiting completion.",
            reusable
          );
        }

        return sendResponse(
          res,
          409,
          "A payment attempt is already being initialized. Please try again shortly."
        );
      }

      throw error;
    }

    // --------------------------------------------------------
    // INITIALIZE PAYSTACK
    // --------------------------------------------------------

    try {
      const paystackResponse = await initializePayment({
        email: user.email,
        amount: finalAmount,
        reference,

        metadata: {
          paymentId: payment._id.toString(),
          enrollmentId:
            enrollment?._id?.toString() || null,
          courseId: course._id.toString(),
          courseTitle: course.title,
          studentId: user._id.toString(),
          paymentMode,
          installmentNumber,
          totalInstallments,
          invoiceId,
        },

        callbackUrl:
          `${process.env.CLIENT_URL}/billing/verify`,
      });

      const authorization = paystackResponse?.data;

      if (
        !paystackResponse?.status ||
        !authorization?.authorization_url
      ) {
        throw new Error(
          "Paystack did not return a payment authorization URL."
        );
      }

      payment.metadata = {
        ...payment.metadata,
        authorizationUrl:
          authorization.authorization_url,
        accessCode: authorization.access_code || null,
      };

      payment.gatewayResponse =
        paystackResponse.data;

      await payment.save();

      return sendResponse(
        res,
        200,
        "Payment initialized successfully.",
        {
          authorizationUrl:
            authorization.authorization_url,
          accessCode:
            authorization.access_code || null,
          reference,
          paymentId: payment._id,
          invoiceId,
          amount: finalAmount,
          currency: PAYSTACK.CURRENCY,
          paymentMode,
          installmentNumber,
          totalInstallments,
        }
      );
    } catch (error) {
      console.error(
        "PAYMENT INITIALIZATION FAILED:",
        error.message
      );

      payment.failureReason =
        error.message ||
        "Payment initialization failed.";

      payment.status = PAYMENT_STATUS.FAILED;

      await payment.save().catch((saveError) => {
        console.error(
          "Could not update failed payment:",
          saveError.message
        );
      });

      throw error;
    }
  }
);

// ============================================================
// CREATE ENROLLMENT AFTER SUCCESSFUL PAYMENT
// ============================================================

const createEnrollmentAfterPayment = async (payment) => {
  const existing = await Enrollment.findOne({
    student: payment.student,
    course: payment.course,
  });

  if (existing) {
    if (
      existing.paymentMode !==
      payment.metadata?.paymentMode
    ) {
      throw new Error(
        "The payment mode does not match the existing enrollment."
      );
    }

    if (existing.courseAccess?.accessRevoked) {
      throw new Error(
        "Access to this enrollment has been revoked."
      );
    }

    return existing;
  }

  const snapshot =
    payment.metadata?.checkoutSnapshot;

  if (!snapshot) {
    throw new Error(
      "The payment checkout snapshot is missing. Please contact support."
    );
  }

  const isInstallment =
    snapshot.paymentMode === "installments";

  const totalStages = Number(
    snapshot.courseAccess?.totalStages ||
      snapshot.installmentPlan?.totalInstallments ||
      1
  );

  if (
    !Number.isInteger(totalStages) ||
    totalStages < 1
  ) {
    throw new Error(
      "The saved course access configuration is invalid."
    );
  }

  if (
    !snapshot.priceSnapshot ||
    !snapshot.curriculumSnapshot ||
    !snapshot.installmentPlan
  ) {
    throw new Error(
      "The saved payment snapshot is incomplete."
    );
  }

  const now = new Date();

  const installmentPlan = {
    enabled: isInstallment,

    totalInstallments: isInstallment
      ? Number(
          snapshot.installmentPlan.totalInstallments
        )
      : 1,

    installmentAmount: isInstallment
      ? Number(
          snapshot.installmentPlan.installmentAmount
        )
      : 0,

    interval:
      snapshot.installmentPlan.interval || "monthly",

    paidInstallments: 0,
    paidAmount: 0,

    remainingAmount: Number(
      snapshot.priceSnapshot.finalPrice
    ),

    fullyPaidAt: null,

    installments: isInstallment
      ? snapshot.installmentPlan.installments.map(
          (item) => ({
            installmentNumber:
              item.installmentNumber,
            amount: item.amount,
            dueAt: null,
            status: "pending",
            payment: null,
            paidAt: null,
          })
        )
      : [],
  };

  const enrollmentData = {
    student: payment.student,
    course: payment.course,

    status: "active",
    paymentMode: snapshot.paymentMode,
    paymentStatus: "unpaid",

    payment: payment._id,
    payments: [payment._id],

    priceSnapshot: snapshot.priceSnapshot,

    coupon: snapshot.coupon || null,

    couponCodeSnapshot:
      snapshot.couponCodeSnapshot || null,

    installmentPlan,

    curriculumSnapshot:
      snapshot.curriculumSnapshot,

    courseAccess: {
      totalStages,
      unlockedStages: 0,
      unlockedPercentage: 0,
      hasFullAccess: false,
      accessRevoked: false,
      accessRevokedAt: null,
      accessRevocationReason: null,
    },

    enrolledAt: now,
  };

  try {
    return await Enrollment.create(enrollmentData);
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    const duplicate = await Enrollment.findOne({
      student: payment.student,
      course: payment.course,
    });

    if (!duplicate) throw error;

    if (
      duplicate.paymentMode !==
      payment.metadata?.paymentMode
    ) {
      throw new Error(
        "An enrollment already exists with a different payment mode."
      );
    }

    return duplicate;
  }
};

// ============================================================
// LINK VERIFIED PAYMENT TO ENROLLMENT
// ============================================================

const linkPaymentToEnrollment = async ({
  enrollment,
  payment,
}) => {
  if (payment.isInstallment) {
    const result = await Enrollment.updateOne(
      {
        _id: enrollment._id,
        "installmentPlan.installments": {
          $elemMatch: {
            installmentNumber:
              payment.installmentNumber,
            status: { $in: ["pending", "overdue"] },
          },
        },
      },
      {
        $set: {
          payment: enrollment.payment || payment._id,
          "installmentPlan.installments.$.payment":
            payment._id,
        },
        $addToSet: {
          payments: payment._id,
        },
      }
    );

    if (result.matchedCount === 0) {
      const refreshed = await Enrollment.findById(
        enrollment._id
      );

      const installment =
        refreshed?.installmentPlan?.installments?.find(
          (item) =>
            Number(item.installmentNumber) ===
            Number(payment.installmentNumber)
        );

      if (
        installment?.payment?.toString() !==
        payment._id.toString()
      ) {
        throw new Error(
          "Could not link the payment to its installment record."
        );
      }

      await Enrollment.updateOne(
        { _id: enrollment._id },
        {
          $addToSet: {
            payments: payment._id,
          },
        }
      );
    }
  } else {
    await Enrollment.updateOne(
      { _id: enrollment._id },
      {
        $set: {
          payment: enrollment.payment || payment._id,
        },
        $addToSet: {
          payments: payment._id,
        },
      }
    );
  }
};

// ============================================================
// APPLY VERIFIED INSTALLMENT
// ============================================================

const applyVerifiedInstallment = async (
  payment,
  enrollment
) => {
  if (enrollment.paymentMode !== "installments") {
    throw new Error(
      "This payment does not match the enrollment payment mode."
    );
  }

  const installmentNumber = Number(
    payment.installmentNumber
  );

  const totalInstallments = Number(
    payment.totalInstallments
  );

  if (
    !Number.isInteger(installmentNumber) ||
    !Number.isInteger(totalInstallments) ||
    installmentNumber < 1 ||
    totalInstallments < 2 ||
    installmentNumber > totalInstallments ||
    totalInstallments !==
      Number(
        enrollment.installmentPlan.totalInstallments
      )
  ) {
    throw new Error(
      "Installment payment information is invalid."
    );
  }

  if (enrollment.courseAccess?.accessRevoked) {
    throw new Error(
      "Access to this enrollment has been revoked."
    );
  }

  const expectedPreviousInstallment =
    installmentNumber - 1;

  const remainingAmount = Math.max(
    0,
    roundMoney(
      Number(
        enrollment.installmentPlan.remainingAmount
      ) - Number(payment.finalAmount)
    )
  );

  const isFinalInstallment =
    installmentNumber === totalInstallments;

  const now = new Date();

  const updatedEnrollment =
    await Enrollment.findOneAndUpdate(
      {
        _id: enrollment._id,
        paymentMode: "installments",
        "courseAccess.accessRevoked": { $ne: true },

        "installmentPlan.paidInstallments":
          expectedPreviousInstallment,

        "installmentPlan.installments": {
          $elemMatch: {
            installmentNumber,
            status: { $in: ["pending", "overdue"] },
          },
        },
      },
      {
        $set: {
          "installmentPlan.installments.$.status":
            "paid",

          "installmentPlan.installments.$.paidAt":
            now,

          "installmentPlan.installments.$.payment":
            payment._id,

          "installmentPlan.remainingAmount":
            isFinalInstallment ? 0 : remainingAmount,

          "courseAccess.unlockedStages":
            installmentNumber,

          "courseAccess.unlockedPercentage":
            roundMoney(
              (installmentNumber / totalInstallments) *
                100
            ),

          "courseAccess.hasFullAccess":
            isFinalInstallment,

          paymentStatus: isFinalInstallment
            ? "paid"
            : "partially_paid",

          ...(isFinalInstallment && {
            "installmentPlan.fullyPaidAt": now,
          }),
        },

        $inc: {
          "installmentPlan.paidInstallments": 1,

          "installmentPlan.paidAmount":
            Number(payment.finalAmount),
        },
      },
      { new: true }
    );

  if (updatedEnrollment) {
    return {
      enrollment: updatedEnrollment,
      firstPaymentApplied:
        expectedPreviousInstallment === 0,
    };
  }

  // Idempotency: do not count an installment twice.
  const currentEnrollment = await Enrollment.findById(
    enrollment._id
  );

  const alreadyPaid =
    currentEnrollment?.installmentPlan?.installments?.some(
      (item) =>
        Number(item.installmentNumber) ===
          installmentNumber &&
        item.status === "paid" &&
        item.payment?.toString() ===
          payment._id.toString()
    );

  if (alreadyPaid) {
    return {
      enrollment: currentEnrollment,
      firstPaymentApplied: false,
    };
  }

  throw new Error(
    "Could not apply this installment. The previous installment may not have been paid."
  );
};

// ============================================================
// APPLY VERIFIED FULL PAYMENT
// ============================================================

const applyVerifiedFullPayment = async (
  payment,
  enrollment
) => {
  if (enrollment.paymentMode !== "full") {
    throw new Error(
      "This payment does not match the enrollment payment mode."
    );
  }

  if (enrollment.courseAccess?.accessRevoked) {
    throw new Error(
      "Access to this enrollment has been revoked."
    );
  }

  const totalStages = Math.max(
    1,
    Number(enrollment.courseAccess?.totalStages || 1)
  );

  const now = new Date();

  const updatedEnrollment =
    await Enrollment.findOneAndUpdate(
      {
        _id: enrollment._id,
        paymentMode: "full",
        "courseAccess.accessRevoked": { $ne: true },
        paymentStatus: { $ne: "paid" },
        "courseAccess.hasFullAccess": { $ne: true },
      },
      {
        $set: {
          paymentStatus: "paid",

          "courseAccess.unlockedStages":
            totalStages,

          "courseAccess.unlockedPercentage": 100,

          "courseAccess.hasFullAccess": true,

          "installmentPlan.paidAmount":
            Number(payment.finalAmount),

          "installmentPlan.remainingAmount": 0,

          "installmentPlan.fullyPaidAt": now,
        },
      },
      { new: true }
    );

  if (updatedEnrollment) {
    return {
      enrollment: updatedEnrollment,
      firstPaymentApplied: true,
    };
  }

  const currentEnrollment = await Enrollment.findById(
    enrollment._id
  );

  if (
    currentEnrollment?.paymentStatus === "paid" &&
    currentEnrollment?.courseAccess?.hasFullAccess
  ) {
    return {
      enrollment: currentEnrollment,
      firstPaymentApplied: false,
    };
  }

  throw new Error(
    "Could not update the full payment enrollment."
  );
};

// ============================================================
// COUNT ENROLLMENT STATISTICS ONCE
// ============================================================

const countEnrollmentStatisticsOnce = async (
  enrollment
) => {
  const claimed = await Enrollment.findOneAndUpdate(
    {
      _id: enrollment._id,
      statisticsCountedAt: null,
    },
    {
      $set: {
        statisticsCountedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!claimed) return false;

  await Promise.all([
    Course.updateOne(
      { _id: enrollment.course },
      { $inc: { totalStudents: 1 } }
    ),

    Student.updateOne(
      { user: enrollment.student },
      { $inc: { totalCoursesEnrolled: 1 } }
    ),
  ]);

  return true;
};

// ============================================================
// RECORD COUPON REDEMPTION
// ============================================================

const recordCouponRedemption = async (enrollment) => {
  if (!enrollment.coupon) return;

  const coupon = await Coupon.findById(
    enrollment.coupon
  ).select(
    "_id maxUsage maxUsagePerUser totalUsed redemptions usedBy"
  );

  if (!coupon) {
    console.error(
      "Coupon redemption failed: coupon no longer exists."
    );
    return;
  }

  const alreadyRedeemed = (
    coupon.redemptions || []
  ).some(
    (entry) =>
      entry.enrollment?.toString() ===
      enrollment._id.toString()
  );

  if (alreadyRedeemed) return;

  const legacyUserUsage = (
    coupon.usedBy || []
  ).some(
    (entry) =>
      entry.user?.toString() ===
      enrollment.student.toString()
  );

  const existingUserRedemptions = (
    coupon.redemptions || []
  ).filter(
    (entry) =>
      entry.user?.toString() ===
      enrollment.student.toString()
  ).length;

  const userUsageCount = Math.max(
    existingUserRedemptions,
    legacyUserUsage ? 1 : 0
  );

  const maxUsagePerUser = Number(
    coupon.maxUsagePerUser || 1
  );

  if (userUsageCount >= maxUsagePerUser) {
    console.error(
      "Coupon redemption limit reached after payment verification.",
      enrollment._id.toString()
    );
    return;
  }

  const filter = {
    _id: coupon._id,
    "redemptions.enrollment": {
      $ne: enrollment._id,
    },
  };

  if (
    coupon.maxUsage !== null &&
    coupon.maxUsage !== undefined
  ) {
    filter.totalUsed = {
      $lt: Number(coupon.maxUsage),
    };
  }

  filter.$expr = {
    $lt: [
      {
        $size: {
          $filter: {
            input: {
              $ifNull: ["$redemptions", []],
            },
            as: "redemption",
            cond: {
              $eq: [
                "$$redemption.user",
                enrollment.student,
              ],
            },
          },
        },
      },
      maxUsagePerUser,
    ],
  };

  const result = await Coupon.updateOne(
    filter,
    {
      $inc: {
        totalUsed: 1,
      },

      $push: {
        redemptions: {
          enrollment: enrollment._id,
          user: enrollment.student,

          discountAmount: Number(
            enrollment.priceSnapshot?.couponDiscount || 0
          ),

          usedAt: new Date(),
        },
      },
    }
  );

  if (result.modifiedCount === 0) {
    const refreshed = await Coupon.findOne({
      _id: coupon._id,
      "redemptions.enrollment": enrollment._id,
    }).select("_id");

    if (!refreshed) {
      console.error(
        "Coupon redemption was not recorded. Check coupon usage limits.",
        enrollment._id.toString()
      );
    }
  }
};

// ============================================================
// SEND PAYMENT RECEIPT
// ============================================================

const sendPaymentReceipt = async (
  payment,
  user,
  course
) => {
  const currentPayment = await Payment.findById(
    payment._id
  ).select("metadata");

  if (currentPayment?.metadata?.receiptEmailSent) {
    return;
  }

  const fiveMinutesAgo = new Date(
    Date.now() - 5 * 60 * 1000
  );

  const claimed = await Payment.findOneAndUpdate(
    {
      _id: payment._id,

      "metadata.receiptEmailSent": {
        $ne: true,
      },

      $or: [
        {
          "metadata.receiptEmailClaimedAt": null,
        },
        {
          "metadata.receiptEmailClaimedAt": {
            $lt: fiveMinutesAgo,
          },
        },
      ],
    },
    {
      $set: {
        "metadata.receiptEmailClaimedAt":
          new Date(),
      },
    },
    { new: true }
  );

  if (!claimed) return;

  const installmentLabel = payment.isInstallment
    ? `Installment ${payment.installmentNumber} of ${payment.totalInstallments}`
    : "Full course payment";

  const htmlContent = paymentReceiptTemplate({
    firstName: user.firstName,

    invoiceId: payment.invoiceId,

    courseTitle:
      course?.title ||
      payment.metadata?.courseTitle ||
      "Course",

    installmentLabel,

    amount: formatNaira(payment.finalAmount),

    date: new Date(
      payment.paidAt || Date.now()
    ).toLocaleString("en-NG", {
      dateStyle: "medium",
      timeStyle: "short",
    }),

    gateway: payment.gateway,
    reference: payment.gatewayReference,
  });

  await sendEmail({
    to: user.email,
    subject: EMAIL_SUBJECTS.PAYMENT_RECEIPT,
    htmlContent,
  });

  await Payment.updateOne(
    { _id: payment._id },
    {
      $set: {
        "metadata.receiptEmailSent": true,
      },

      $unset: {
        "metadata.receiptEmailClaimedAt": 1,
      },
    }
  );
};

// ============================================================
// VERIFY COURSE PAYMENT
// POST /payments/verify
// ============================================================

export const verifyCoursePayment = asyncHandler(
  async (req, res) => {
    const { reference } = req.body;

    if (
      typeof reference !== "string" ||
      !reference.trim()
    ) {
      return sendResponse(
        res,
        400,
        "Payment reference is required."
      );
    }

    const payment = await Payment.findOne({
      gatewayReference: reference.trim(),
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
    });

    if (!payment) {
      return sendResponse(
        res,
        404,
        "Payment record not found."
      );
    }

    if (payment.gateway !== "paystack") {
      return sendResponse(
        res,
        400,
        "Unsupported payment gateway."
      );
    }

    if (
      payment.status === PAYMENT_STATUS.FAILED
    ) {
      return sendResponse(
        res,
        400,
        "This payment attempt has already failed. Please initialize a new payment."
      );
    }

    const account = await getStudentAccount(
      req.user._id
    );

    if (!account) {
      return sendResponse(
        res,
        404,
        "Student account not found."
      );
    }

    const { user } = account;

    // --------------------------------------------------------
    // VERIFY WITH PAYSTACK
    // --------------------------------------------------------

    if (
      payment.status !== PAYMENT_STATUS.SUCCESS
    ) {
      const verification = await verifyPayment(
        payment.gatewayReference
      );

      const transaction = verification?.data;

      if (
        !verification?.status ||
        !transaction
      ) {
        return sendResponse(
          res,
          400,
          "Could not verify this payment with Paystack."
        );
      }

      const transactionStatus = String(
        transaction.status || ""
      ).toLowerCase();

      if (transactionStatus !== "success") {
        if (
          ["failed", "abandoned"].includes(
            transactionStatus
          )
        ) {
          payment.status = PAYMENT_STATUS.FAILED;

          payment.failureReason =
            transaction.gateway_response ||
            "Payment was not successful.";

          await payment.save();
        }

        return sendResponse(
          res,
          400,
          "Payment has not been confirmed as successful.",
          {
            paymentStatus: transactionStatus,
            reference: payment.gatewayReference,
          }
        );
      }

      // ------------------------------------------------------
      // VERIFY REFERENCE
      // ------------------------------------------------------

      if (
        transaction.reference !==
        payment.gatewayReference
      ) {
        return sendResponse(
          res,
          400,
          "Payment reference mismatch."
        );
      }

      // ------------------------------------------------------
      // VERIFY AMOUNT AND CURRENCY
      // ------------------------------------------------------

      const expectedKobo = Math.round(
        Number(payment.finalAmount) * 100
      );

      if (
        transaction.currency !==
          PAYSTACK.CURRENCY ||
        Number(transaction.amount) !== expectedKobo
      ) {
        return sendResponse(
          res,
          400,
          "The verified payment amount does not match this payment."
        );
      }

      // ------------------------------------------------------
      // VERIFY CUSTOMER EMAIL
      // ------------------------------------------------------

      if (
        transaction.customer?.email &&
        transaction.customer.email.toLowerCase() !==
          user.email.toLowerCase()
      ) {
        return sendResponse(
          res,
          400,
          "The payment customer does not match this student account."
        );
      }

      // ------------------------------------------------------
      // MARK PAYMENT SUCCESSFUL
      //
      // Enrollment creation happens after this save.
      // ------------------------------------------------------

      payment.status = PAYMENT_STATUS.SUCCESS;

      payment.paidAt = transaction.paid_at
        ? new Date(transaction.paid_at)
        : new Date();

      payment.verifiedAt = new Date();

      payment.gatewayResponse = transaction;

      payment.remainingRefundableAmount =
        Number(payment.finalAmount);

      await payment.save();
    }

    // --------------------------------------------------------
    // GET OR CREATE ENROLLMENT
    // --------------------------------------------------------

    let enrollment;

    try {
      enrollment = await createEnrollmentAfterPayment(
        payment
      );
    } catch (error) {
      console.error(
        "ENROLLMENT CREATION AFTER PAYMENT FAILED:",
        error.message
      );

      return sendResponse(
        res,
        500,
        "Payment was verified successfully, but enrollment could not be created. Your payment is recorded. Please retry verification or contact support."
      );
    }

    // --------------------------------------------------------
    // LINK PAYMENT TO ENROLLMENT
    // --------------------------------------------------------

    try {
      payment.enrollment = enrollment._id;

      await payment.save();

      await linkPaymentToEnrollment({
        enrollment,
        payment,
      });
    } catch (error) {
      console.error(
        "PAYMENT-ENROLLMENT LINK FAILED:",
        error.message
      );

      return sendResponse(
        res,
        500,
        "Payment was verified, but the payment record could not be linked to enrollment. Please retry verification."
      );
    }

    // --------------------------------------------------------
    // APPLY COURSE ACCESS
    // --------------------------------------------------------

    let result;

    try {
      if (payment.isInstallment) {
        result = await applyVerifiedInstallment(
          payment,
          enrollment
        );
      } else {
        result = await applyVerifiedFullPayment(
          payment,
          enrollment
        );
      }
    } catch (error) {
      console.error(
        "VERIFIED PAYMENT ACCESS APPLICATION FAILED:",
        error.message
      );

      return sendResponse(
        res,
        500,
        "Payment was verified, but course access could not be updated. Please retry verification."
      );
    }

    const updatedEnrollment = result.enrollment;

    if (!updatedEnrollment) {
      return sendResponse(
        res,
        500,
        "Payment was verified, but enrollment access could not be updated. Please contact support."
      );
    }

    // --------------------------------------------------------
    // COUNT ENROLLMENT STATISTICS ONCE
    // --------------------------------------------------------

    try {
      await countEnrollmentStatisticsOnce(
        updatedEnrollment
      );
    } catch (statisticsError) {
      console.error(
        "Enrollment statistics update failed:",
        statisticsError.message
      );
    }

    // --------------------------------------------------------
    // RECORD COUPON REDEMPTION
    // --------------------------------------------------------

    try {
      await recordCouponRedemption(
        updatedEnrollment
      );
    } catch (couponError) {
      console.error(
        "Coupon redemption recording failed:",
        couponError.message
      );
    }

    // --------------------------------------------------------
    // SEND RECEIPT
    // --------------------------------------------------------

    const course = await Course.findById(
      payment.course
    ).select("title");

    try {
      await sendPaymentReceipt(
        payment,
        user,
        course
      );
    } catch (emailError) {
      console.error(
        "Payment receipt email failed:",
        emailError.message
      );
    }

    // --------------------------------------------------------
    // RESPONSE
    // --------------------------------------------------------

    const [
      refreshedPayment,
      refreshedEnrollment,
    ] = await Promise.all([
      Payment.findById(payment._id)
        .populate("course", "title slug")
        .populate("enrollment"),

      Enrollment.findById(updatedEnrollment._id),
    ]);

    return sendResponse(
      res,
      200,
      "Payment verified and enrollment confirmed successfully.",
      {
        payment: refreshedPayment,
        enrollment: refreshedEnrollment,
        courseAccess:
          refreshedEnrollment?.courseAccess,
      }
    );
  }
);

// ============================================================
// PAYMENT HISTORY
// GET /payments/history
// ============================================================

export const getPaymentHistory = asyncHandler(
  async (req, res) => {
    const page = Math.max(
      Number(req.query.page) || 1,
      1
    );

    const limit = Math.min(
      Math.max(Number(req.query.limit) || 10, 1),
      100
    );

    const filter = {
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
    };

    const [payments, total] = await Promise.all([
      Payment.find(filter)
        .populate(
          "course",
          "title slug thumbnail"
        )
        .populate(
          "enrollment",
          "paymentMode paymentStatus"
        )
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Payment.countDocuments(filter),
    ]);

    return sendResponse(
      res,
      200,
      "Payment history retrieved successfully.",
      {
        payments,

        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      }
    );
  }
);

// ============================================================
// GET PAYMENT RECEIPT
// GET /payments/receipts/:id
// ============================================================

export const getReceipt = asyncHandler(
  async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendResponse(
        res,
        400,
        "Invalid payment ID."
      );
    }

    const payment = await Payment.findOne({
      _id: req.params.id,
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
      status: PAYMENT_STATUS.SUCCESS,
    })
      .populate("course", "title slug")
      .populate(
        "enrollment",
        "paymentMode paymentStatus"
      );

    if (!payment) {
      return sendResponse(
        res,
        404,
        "Payment receipt not found."
      );
    }

    return sendResponse(
      res,
      200,
      "Payment receipt retrieved successfully.",
      {
        receipt: {
          invoiceId: payment.invoiceId,
          reference: payment.gatewayReference,
          course: payment.course,

          paymentMode: payment.isInstallment
            ? "installments"
            : "full",

          installmentNumber:
            payment.installmentNumber,

          totalInstallments:
            payment.totalInstallments,

          amount: payment.amount,
          discountAmount: payment.discountAmount,
          amountPaid: payment.finalAmount,

          currency: payment.currency,
          gateway: payment.gateway,

          paidAt: payment.paidAt,
          verifiedAt: payment.verifiedAt,
          status: payment.status,
        },
      }
    );
  }
);
