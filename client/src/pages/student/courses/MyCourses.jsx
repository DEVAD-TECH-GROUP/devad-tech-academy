import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  getEnrolledCourses,
  browseCourses,
} from "../../../services/student/courseService";

import SearchBar from "../../../components/common/SearchBar";
import Tabs from "../../../components/common/Tabs";
import ProgressBar from "../../../components/common/ProgressBar";
import EmptyState from "../../../components/common/EmptyState";
import { SkeletonCard } from "../../../components/common/Skeleton";

import {
  formatNaira,
  getCourseThumbnail,
  getEffectivePrice,
  getEnrollmentParts,
  getNextInstallment,
  getPaymentLabel,
  getRemainingAmount,
  getResponseData,
  isFreeCourse,
  isPaidEnrollment,
  isPendingEnrollment,
  normalizeCourses,
} from "../../../utils/courseHelpers";

// ------------------------------------------------------------
// PAYMENT HELPERS
// ------------------------------------------------------------

const getPendingPayment = (item) =>
  item?.pendingPayment ||
  item?.payment ||
  item?.pendingTransaction ||
  item?.enrollment?.pendingPayment ||
  null;

const toValidAmount = (...values) => {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;

    const amount = Number(value);

    if (Number.isFinite(amount) && amount >= 0) {
      return amount;
    }
  }

  return null;
};

// Actual amount saved for this particular pending transaction.
// Never use the current course price as a fallback.
const getPendingAmount = (payment, enrollment) => {
  const savedAmount = toValidAmount(
    payment?.finalAmount,
    payment?.amount,
    payment?.metadata?.finalAmount,
    payment?.metadata?.checkoutSnapshot?.finalAmount,
  );

  if (savedAmount !== null) return savedAmount;

  // Legacy enrollment-based pending installment records.
  if (enrollment) {
    const mode = enrollment.paymentMode;

    if (mode === "installments") {
      return toValidAmount(
        getNextInstallment(enrollment)?.amount,
        getRemainingAmount(enrollment),
      );
    }

    return toValidAmount(getRemainingAmount(enrollment));
  }

  return null;
};

// The original full course price saved when checkout started.
// This is deliberately separate from the amount being paid today.
const getOriginalCoursePrice = (payment, enrollment) => {
  const snapshot = payment?.metadata?.checkoutSnapshot || {};
  const priceSnapshot =
    snapshot.priceSnapshot ||
    snapshot.coursePriceSnapshot ||
    payment?.priceSnapshot ||
    enrollment?.priceSnapshot ||
    {};

  const savedCourse = snapshot.course || {};

  return toValidAmount(
    snapshot.effectivePrice,
    snapshot.coursePrice,
    snapshot.originalCoursePrice,
    snapshot.price,
    snapshot.priceAtCheckout,
    snapshot.finalCoursePrice,
    snapshot.course?.effectivePrice,
    snapshot.course?.price,
    snapshot.course?.finalPrice,
    priceSnapshot.effectivePrice,
    priceSnapshot.coursePrice,
    priceSnapshot.originalPrice,
    priceSnapshot.finalPrice,
    priceSnapshot.price,
    savedCourse.effectivePrice,
    savedCourse.price,
    enrollment?.coursePriceSnapshot?.effectivePrice,
    enrollment?.coursePriceSnapshot?.price,
    enrollment?.coursePriceSnapshot?.finalPrice,
  );
};

const getPendingMode = (payment, enrollment) =>
  payment?.metadata?.paymentMode ||
  payment?.paymentMode ||
  enrollment?.paymentMode ||
  "full";

const hasDifferentPrice = (originalPrice, currentPrice) =>
  originalPrice !== null &&
  currentPrice !== null &&
  Math.abs(originalPrice - currentPrice) > 0.009;

// ------------------------------------------------------------
// SMALL COMPONENTS
// ------------------------------------------------------------

function CourseThumb({ course, onClick }) {
  const url = getCourseThumbnail(course);

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full h-36 bg-accentDim flex items-center justify-center overflow-hidden"
    >
      {url ? (
        <img
          src={url}
          alt={course.title}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      ) : (
        <span className="text-5xl">📚</span>
      )}
    </button>
  );
}

function CourseHeading({ course, onClick }) {
  const instructor = [course.instructor?.firstName, course.instructor?.lastName]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <button type="button" onClick={onClick} className="text-left w-full">
        <p className="text-sm font-semibold text-text mb-1 line-clamp-2 hover:text-accent transition">
          {course.title}
        </p>
      </button>

      {instructor && <p className="text-xs text-muted mb-3">{instructor}</p>}
    </>
  );
}

function CardShell({ children }) {
  return (
    <article className="bg-surface border border-border rounded-2xl overflow-hidden hover:border-accent/40 transition">
      {children}
    </article>
  );
}

// ------------------------------------------------------------
// ENROLLED CARD
// ------------------------------------------------------------

function EnrolledCard({ course, enrollment, onOpen, onLearn }) {
  const progress = Number(enrollment?.progress || 0);
  const access = enrollment?.courseAccess || {};
  const plan = enrollment?.installmentPlan;

  const free = isFreeCourse(course) || enrollment?.paymentMode === "free";

  const hasFullAccess = Boolean(
    access.hasFullAccess || enrollment?.paymentStatus === "paid" || free,
  );

  const paidInstallments = Number(plan?.paidInstallments || 0);
  const totalInstallments = Number(plan?.totalInstallments || 0);
  const nextInstallment = getNextInstallment(enrollment);

  const needsNextPayment =
    enrollment?.paymentMode === "installments" && !hasFullAccess;

  const remaining = getRemainingAmount(enrollment);

  return (
    <CardShell>
      <CourseThumb course={course} onClick={onOpen} />

      <div className="p-4">
        <CourseHeading course={course} onClick={onOpen} />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">Payment status</span>

            <span
              className={`text-xs font-semibold ${
                hasFullAccess ? "text-green-500" : "text-accent"
              }`}
            >
              {free ? "Free" : getPaymentLabel(enrollment?.paymentStatus)}
            </span>
          </div>

          {needsNextPayment && (
            <div className="bg-background rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Installments paid</span>

                <span className="font-semibold text-text">
                  {paidInstallments} / {totalInstallments}
                </span>
              </div>

              <ProgressBar
                value={paidInstallments}
                max={totalInstallments || 1}
                height="sm"
              />

              <div className="flex justify-between text-xs">
                <span className="text-muted">Remaining balance</span>

                <span className="font-semibold text-text">
                  {formatNaira(remaining)}
                </span>
              </div>
            </div>
          )}

          {access.totalStages > 0 && !hasFullAccess && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted">Stages unlocked</span>

              <span className="font-semibold text-text">
                {access.unlockedStages || 0} / {access.totalStages}
              </span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-muted">Learning progress</span>

              <span className="font-semibold text-text">{progress}%</span>
            </div>

            <ProgressBar value={progress} max={100} height="sm" />
          </div>

          {/* START / CONTINUE LEARNING */}

          <button
            type="button"
            onClick={onLearn}
            className="w-full py-2.5 rounded-xl text-xs font-semibold transition bg-accent text-white hover:bg-accent/90"
          >
            {progress > 0 ? "Continue Learning" : "Start Learning"}
          </button>

          {/* NEXT INSTALLMENT */}

          {needsNextPayment && (
            <button
              type="button"
              onClick={onOpen}
              className="w-full py-2 rounded-xl text-xs font-semibold border border-border text-text hover:border-accent hover:text-accent transition"
            >
              Pay next installment
              {nextInstallment?.amount
                ? ` — ${formatNaira(nextInstallment.amount)}`
                : ""}
            </button>
          )}
        </div>
      </div>
    </CardShell>
  );
}

// ------------------------------------------------------------
// PENDING PAYMENT CARD
// ------------------------------------------------------------

function PendingCard({ course, enrollment, payment, onOpen }) {
  const amount = getPendingAmount(payment, enrollment);
  const mode = getPendingMode(payment, enrollment);

  const originalCoursePrice = getOriginalCoursePrice(payment, enrollment);

  const currentCoursePrice = getEffectivePrice(course);

  const priceChanged = hasDifferentPrice(
    originalCoursePrice,
    currentCoursePrice,
  );

  const isInstallment = mode === "installments";

  const installmentNumber = payment?.installmentNumber;
  const totalInstallments = payment?.totalInstallments;

  return (
    <CardShell>
      <CourseThumb course={course} onClick={onOpen} />

      <div className="p-4">
        <CourseHeading course={course} onClick={onOpen} />

        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-3 mb-3">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-yellow-500" />

            <p className="text-xs font-semibold text-text">
              Payment not completed
            </p>
          </div>

          <p className="text-[11px] text-muted mt-1">
            Your payment is waiting to be completed. You are not enrolled until
            payment is successfully confirmed.
          </p>
        </div>

        <div className="bg-background rounded-xl p-3 mb-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {isInstallment
                ? "Pending installment amount"
                : "Your checkout amount"}
            </span>

            <span className="text-lg font-bold text-text">
              {amount !== null ? formatNaira(amount) : "Not available"}
            </span>
          </div>

          {amount === null && (
            <p className="text-[11px] text-muted">
              Continue to your existing checkout to confirm the saved payment
              amount.
            </p>
          )}

          {isInstallment && (
            <div className="border-t border-border pt-2 flex items-center justify-between text-xs">
              <span className="text-muted">Payment plan</span>

              <span className="font-semibold text-text">
                {installmentNumber && totalInstallments
                  ? `Installment ${installmentNumber} of ${totalInstallments}`
                  : "Installment payment"}
              </span>
            </div>
          )}
        </div>

        {priceChanged && (
          <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3 mb-3">
            <p className="text-xs font-semibold text-text">
              The course price has changed
            </p>

            <div className="mt-2 space-y-2">
              <div className="flex justify-between items-center gap-2 text-xs">
                <span className="text-muted">
                  Price when you started checkout
                </span>

                <span className="font-semibold text-text">
                  {formatNaira(originalCoursePrice)}
                </span>
              </div>

              <div className="flex justify-between items-center gap-2 text-xs">
                <span className="text-muted">Current advertised price</span>

                <span className="font-semibold text-text">
                  {formatNaira(currentCoursePrice)}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-muted mt-2">
              These prices are shown separately so you can distinguish your
              original checkout from the course's current price. Your pending
              payment amount is shown above.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={onOpen}
          className="w-full py-2.5 rounded-xl text-xs font-semibold transition bg-accent text-white hover:bg-accent/90"
        >
          Continue Payment
        </button>
      </div>
    </CardShell>
  );
}

// ------------------------------------------------------------
// BROWSE CARD
// ------------------------------------------------------------

function BrowseCard({ course, status, onOpen }) {
  const price = getEffectivePrice(course);
  const free = isFreeCourse(course);

  return (
    <CardShell>
      <CourseThumb course={course} onClick={onOpen} />

      <div className="p-4">
        <CourseHeading course={course} onClick={onOpen} />

        <div className="flex items-center justify-between mb-3">
          <span className="text-xs text-yellow">
            ★ {course.averageRating || "New"}
          </span>

          <span className="text-xs text-accent font-semibold">
            {free ? "Free" : formatNaira(price)}
          </span>
        </div>

        {status === "pending" && (
          <p className="text-[11px] text-muted mb-3">
            You have an existing checkout for this course.
          </p>
        )}

        {status === "enrolled" && (
          <p className="text-[11px] text-green-500 mb-3">
            You already have access to this course.
          </p>
        )}

        <button
          type="button"
          onClick={onOpen}
          className={`w-full py-2.5 rounded-xl text-xs font-semibold transition ${
            status === "enrolled"
              ? "border border-border text-text hover:border-accent hover:text-accent"
              : "bg-accent text-white hover:bg-accent/90"
          }`}
        >
          {status === "enrolled"
            ? "Open Course"
            : status === "pending"
              ? "View Existing Payment"
              : free
                ? "View & Enroll"
                : "View Course"}
        </button>
      </div>
    </CardShell>
  );
}

// ------------------------------------------------------------
// PAGE
// ------------------------------------------------------------

export default function MyCourses() {
  const navigate = useNavigate();

  const [tab, setTab] = useState("enrolled");
  const [search, setSearch] = useState("");

  const [enrolledItems, setEnrolledItems] = useState([]);
  const [loadingEnrolled, setLoadingEnrolled] = useState(true);

  const [browseItems, setBrowseItems] = useState([]);
  const [loadingBrowse, setLoadingBrowse] = useState(false);

  // ----------------------------------------------------------
  // FETCH ENROLLMENTS AND PENDING PAYMENTS
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      setLoadingEnrolled(true);

      try {
        const response = await getEnrolledCourses();

        if (mounted) {
          setEnrolledItems(normalizeCourses(getResponseData(response)));
        }
      } catch (error) {
        if (mounted) setEnrolledItems([]);

        console.error(
          "Could not load enrolled courses:",
          error.response?.data?.message || error.message,
        );
      } finally {
        if (mounted) setLoadingEnrolled(false);
      }
    };

    load();

    return () => {
      mounted = false;
    };
  }, []);

  // ----------------------------------------------------------
  // FETCH BROWSE
  // ----------------------------------------------------------

  useEffect(() => {
    if (tab !== "browse") return undefined;

    let mounted = true;

    const load = async () => {
      setLoadingBrowse(true);

      try {
        const response = await browseCourses({
          search: search.trim(),
        });

        if (mounted) {
          setBrowseItems(normalizeCourses(getResponseData(response)));
        }
      } catch (error) {
        if (mounted) setBrowseItems([]);

        console.error(
          "Could not load courses:",
          error.response?.data?.message || error.message,
        );
      } finally {
        if (mounted) setLoadingBrowse(false);
      }
    };

    load();

    return () => {
      mounted = false;
    };
  }, [tab, search]);

  // ----------------------------------------------------------
  // SPLIT ENROLLED AND PENDING
  // ----------------------------------------------------------

  const { enrolled, pending } = useMemo(() => {
    const paid = [];
    const unpaid = [];

    enrolledItems.forEach((item) => {
      const { course, enrollment } = getEnrollmentParts(item);

      if (!course?._id) return;

      const payment = getPendingPayment(item);

      if (isPaidEnrollment(enrollment, course)) {
        paid.push({ course, enrollment });
        return;
      }

      if (
        isPendingEnrollment(enrollment, course) ||
        payment?.status === "pending"
      ) {
        // Keep the original item so the pending card can access
        // all payment details returned by the existing API response.
        unpaid.push({
          item,
          course,
          enrollment,
          payment,
        });
      }
    });

    return {
      enrolled: paid,
      pending: unpaid,
    };
  }, [enrolledItems]);

  // ----------------------------------------------------------
  // COURSE STATUS
  // ----------------------------------------------------------

  const statusByCourse = useMemo(() => {
    const map = {};

    enrolled.forEach(({ course }) => {
      map[course._id] = "enrolled";
    });

    pending.forEach(({ course }) => {
      map[course._id] = "pending";
    });

    return map;
  }, [enrolled, pending]);

  // ----------------------------------------------------------
  // SEARCH FILTER
  // ----------------------------------------------------------

  const filterBySearch = (list) => {
    const query = search.trim().toLowerCase();

    if (!query) return list;

    return list.filter(({ course }) =>
      [course.title, course.instructor?.firstName, course.instructor?.lastName]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query)),
    );
  };

  const visibleEnrolled = useMemo(
    () => filterBySearch(enrolled),
    [enrolled, search],
  );

  const visiblePending = useMemo(
    () => filterBySearch(pending),
    [pending, search],
  );

  // ----------------------------------------------------------
  // NAVIGATION
  // ----------------------------------------------------------

  // Open course details.
  const openCourse = (course) => {
    if (!course?._id) return;

    navigate(`/student/courses/${course._id}`);
  };

  // Open LessonPlayer and let it choose the resume or first
  // unlocked lesson.
  const startLearning = (course) => {
    if (!course?._id) return;

    navigate(`/student/courses/${course._id}/lesson/start`);
  };

  const goBrowse = () => {
    setSearch("");
    setTab("browse");
  };

  // ----------------------------------------------------------
  // RENDER HELPERS
  // ----------------------------------------------------------

  const grid = "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4";

  const renderSkeletons = () => (
    <div className={grid}>
      {[...Array(6)].map((_, index) => (
        <SkeletonCard key={index} />
      ))}
    </div>
  );

  const renderContent = () => {
    // --------------------------------------------------------
    // ENROLLED TAB
    // --------------------------------------------------------

    if (tab === "enrolled") {
      if (loadingEnrolled) return renderSkeletons();

      if (visibleEnrolled.length === 0) {
        return (
          <EmptyState
            icon="📚"
            title={search.trim() ? "No courses found" : "No enrolled courses"}
            message={
              search.trim()
                ? "No enrolled course matches your search."
                : "Courses appear here after your payment is successfully confirmed. Browse available courses to get started."
            }
            action={goBrowse}
            actionLabel="Browse Courses"
          />
        );
      }

      return (
        <div className="space-y-4">
          {pending.length > 0 && !search.trim() && (
            <button
              type="button"
              onClick={() => setTab("pending")}
              className="w-full text-left rounded-2xl border border-yellow-500/30 bg-yellow-500/5 p-4 hover:border-yellow-500/50 transition"
            >
              <p className="text-sm font-semibold text-text">
                {pending.length} payment
                {pending.length > 1 ? "s" : ""} awaiting completion
              </p>

              <p className="text-xs text-muted mt-0.5">
                These courses are not yet enrolled. Complete payment to get
                access.
              </p>
            </button>
          )}

          <div className={grid}>
            {visibleEnrolled.map(({ course, enrollment }) => (
              <EnrolledCard
                key={enrollment?._id || course._id}
                course={course}
                enrollment={enrollment}
                onOpen={() => openCourse(course)}
                onLearn={() => startLearning(course)}
              />
            ))}
          </div>
        </div>
      );
    }

    // --------------------------------------------------------
    // PENDING TAB
    // --------------------------------------------------------

    if (tab === "pending") {
      if (loadingEnrolled) return renderSkeletons();

      if (visiblePending.length === 0) {
        return (
          <EmptyState
            icon="✅"
            title="No pending payments"
            message="You have no incomplete course checkouts. When you start a payment but do not finish it, it will appear here."
            action={goBrowse}
            actionLabel="Browse Courses"
          />
        );
      }

      return (
        <div className="space-y-3">
          <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-3">
            <p className="text-xs text-muted">
              These are payments you started but have not completed. Your
              pending payment amount is kept separate from the course's current
              advertised price.
            </p>
          </div>

          <div className={grid}>
            {visiblePending.map(({ item, course, enrollment, payment }) => (
              <PendingCard
                key={payment?._id || enrollment?._id || course._id}
                item={item}
                course={course}
                enrollment={enrollment}
                payment={payment}
                onOpen={() => openCourse(course)}
              />
            ))}
          </div>
        </div>
      );
    }

    // --------------------------------------------------------
    // BROWSE TAB
    // --------------------------------------------------------

    if (loadingBrowse) return renderSkeletons();

    const browseCourseList = browseItems
      .map((item) => getEnrollmentParts(item).course)
      .filter((course) => course?._id);

    if (browseCourseList.length === 0) {
      return (
        <EmptyState
          icon="🔍"
          title="No courses found"
          message="No courses match your search."
        />
      );
    }

    return (
      <div className={grid}>
        {browseCourseList.map((course) => (
          <BrowseCard
            key={course._id}
            course={course}
            status={statusByCourse[course._id]}
            onOpen={() => openCourse(course)}
          />
        ))}
      </div>
    );
  };

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <div className="space-y-5 fi">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="dsp text-xl font-bold text-text">My Courses</h1>

          <p className="text-xs text-muted mt-1">
            Manage your learning, pending payments and available courses.
          </p>
        </div>

        <button
          onClick={goBrowse}
          className="bg-accent hover:bg-accent/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
        >
          + Explore Courses
        </button>
      </div>

      <Tabs
        tabs={[
          {
            key: "enrolled",
            label: `Enrolled${enrolled.length ? ` (${enrolled.length})` : ""}`,
            icon: "📚",
          },
          {
            key: "pending",
            label: `Pending${pending.length ? ` (${pending.length})` : ""}`,
            icon: "⏳",
          },
          {
            key: "browse",
            label: "Browse All",
            icon: "🔍",
          },
        ]}
        active={tab}
        onChange={setTab}
      />

      <SearchBar onSearch={setSearch} placeholder="Search courses..." />

      {renderContent()}
    </div>
  );
}
