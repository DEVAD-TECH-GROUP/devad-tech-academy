// src/utils/courseHelpers.js

export const formatNaira = (amount) =>
  `₦${Number(amount || 0).toLocaleString("en-NG", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

export const getResponseData = (response) =>
  response?.data?.data ?? response?.data ?? {};

export const normalizeCourses = (data) => {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.courses)) return data.courses;
  if (Array.isArray(data?.enrollments)) return data.enrollments;
  return [];
};

export const getCourseThumbnail = (course) => {
  const thumbnail = course?.thumbnail;

  if (!thumbnail || thumbnail.isActive === false) return "";

  return thumbnail.image?.url || "";
};

export const isDiscountActive = (course) =>
  Number(course?.discountPrice) > 0 &&
  (!course?.discountExpiry || new Date(course.discountExpiry) > new Date());

export const getEffectivePrice = (course) =>
  Number(isDiscountActive(course) ? course.discountPrice : course?.price || 0);

export const isFreeCourse = (course) =>
  Boolean(course?.isFree) || getEffectivePrice(course) <= 0;

export const getPaymentLabel = (status) => {
  const labels = {
    unpaid: "Payment pending",
    partially_paid: "Partially paid",
    paid: "Fully paid",
    partially_refunded: "Partially refunded",
    refunded: "Refunded",
  };

  return labels[status] || "Payment status unavailable";
};

export const getEnrollmentParts = (item) => {
  const course = item?.course || item;
  const enrollment = item?.course ? item : item?.enrollment || null;

  return { course, enrollment };
};

const ACTIVE_PAYMENT_STATUSES = ["paid", "partially_paid", "partially_refunded"];

/**
 * A student is ENROLLED only after a successful payment
 * (or when the course is free).
 */
export const isPaidEnrollment = (enrollment, course) => {
  if (!enrollment) return false;

  if (enrollment.paymentStatus === "refunded") return false;

  if (enrollment.paymentMode === "free") return true;

  if (ACTIVE_PAYMENT_STATUSES.includes(enrollment.paymentStatus)) return true;

  if (enrollment.courseAccess?.hasFullAccess) return true;

  return isFreeCourse(course);
};

/**
 * Enrollment record exists but payment has not succeeded yet.
 */
export const isPendingEnrollment = (enrollment, course) =>
  Boolean(enrollment) &&
  enrollment.paymentStatus !== "refunded" &&
  !isPaidEnrollment(enrollment, course);

export const getNextInstallment = (enrollment) =>
  enrollment?.installmentPlan?.installments?.find(
    (item) => item.status === "pending" || item.status === "overdue",
  ) || null;

export const getRemainingAmount = (enrollment, fallback = 0) =>
  Number(
    enrollment?.installmentPlan?.remainingAmount ??
      enrollment?.priceSnapshot?.finalPrice ??
      fallback,
  );
