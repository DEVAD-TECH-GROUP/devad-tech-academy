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

function EnrolledCard({ course, enrollment, onOpen }) {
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

  return (
    <CardShell>
      <CourseThumb course={course} onClick={onOpen} />

      <div className="p-4">
        <CourseHeading course={course} onClick={onOpen} />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">Payment</span>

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
                <span className="text-muted">Installments</span>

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
                <span className="text-muted">Remaining</span>

                <span className="font-semibold text-text">
                  {formatNaira(getRemainingAmount(enrollment))}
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
              <span className="text-muted">Progress</span>

              <span className="font-semibold text-text">{progress}%</span>
            </div>

            <ProgressBar value={progress} max={100} height="sm" />
          </div>

          <button
            type="button"
            onClick={onOpen}
            className="w-full py-2.5 rounded-xl text-xs font-semibold transition bg-accent text-white hover:bg-accent/90"
          >
            {progress > 0 ? "Continue Learning" : "Start Learning"}
          </button>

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

function PendingCard({ course, enrollment, onOpen }) {
  const mode = enrollment?.paymentMode;
  const amount =
    mode === "installments"
      ? getNextInstallment(enrollment)?.amount ||
        getRemainingAmount(enrollment, getEffectivePrice(course))
      : getRemainingAmount(enrollment, getEffectivePrice(course));

  return (
    <CardShell>
      <CourseThumb course={course} onClick={onOpen} />

      <div className="p-4">
        <CourseHeading course={course} onClick={onOpen} />

        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-3 mb-3">
          <p className="text-xs font-semibold text-text">Awaiting payment</p>

          <p className="text-[11px] text-muted mt-0.5">
            You'll be enrolled as soon as your payment is confirmed.
          </p>
        </div>

        <div className="flex items-center justify-between text-xs mb-3">
          <span className="text-muted">Amount due</span>

          <span className="font-bold text-text">{formatNaira(amount)}</span>
        </div>

        <button
          type="button"
          onClick={onOpen}
          className="w-full py-2.5 rounded-xl text-xs font-semibold transition bg-accent text-white hover:bg-accent/90"
        >
          Complete Payment
        </button>
      </div>
    </CardShell>
  );
}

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
              ? "Complete Payment"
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
  // FETCH ENROLLMENTS (once)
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
  // FETCH BROWSE (on tab / search)
  // ----------------------------------------------------------

  useEffect(() => {
    if (tab !== "browse") return undefined;

    let mounted = true;

    const load = async () => {
      setLoadingBrowse(true);

      try {
        const response = await browseCourses({ search: search.trim() });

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
  // SPLIT: ENROLLED (paid) vs PENDING (unpaid)
  // ----------------------------------------------------------

  const { enrolled, pending } = useMemo(() => {
    const paid = [];
    const unpaid = [];

    enrolledItems.forEach((item) => {
      const { course, enrollment } = getEnrollmentParts(item);

      if (!course?._id) return;

      if (isPaidEnrollment(enrollment, course)) {
        paid.push({ course, enrollment });
      } else if (isPendingEnrollment(enrollment, course)) {
        unpaid.push({ course, enrollment });
      }
    });

    return { enrolled: paid, pending: unpaid };
  }, [enrolledItems]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enrolled, search],
  );

  const visiblePending = useMemo(
    () => filterBySearch(pending),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending, search],
  );

  // ----------------------------------------------------------
  // NAVIGATION
  // ----------------------------------------------------------

  const openCourse = (course) => {
    if (course?._id) navigate(`/student/courses/${course._id}`);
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
                : "You're enrolled in a course once your payment succeeds. Find a course to get started."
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
                {pending.length} course{pending.length > 1 ? "s" : ""} awaiting
                payment
              </p>

              <p className="text-xs text-muted mt-0.5">
                Complete payment to get enrolled. Tap to review.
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
              />
            ))}
          </div>
        </div>
      );
    }

    if (tab === "pending") {
      if (loadingEnrolled) return renderSkeletons();

      if (visiblePending.length === 0) {
        return (
          <EmptyState
            icon="✅"
            title="No pending payments"
            message="You have no courses waiting for payment."
            action={goBrowse}
            actionLabel="Browse Courses"
          />
        );
      }

      return (
        <div className={grid}>
          {visiblePending.map(({ course, enrollment }) => (
            <PendingCard
              key={enrollment?._id || course._id}
              course={course}
              enrollment={enrollment}
              onOpen={() => openCourse(course)}
            />
          ))}
        </div>
      );
    }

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

  return (
    <div className="space-y-5 fi">
      {/* HEADER */}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="dsp text-xl font-bold text-text">My Courses</h1>

          <p className="text-xs text-muted mt-1">
            Your learning, payments and course access in one place.
          </p>
        </div>

        <button
          onClick={goBrowse}
          className="bg-accent hover:bg-accent/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
        >
          + Explore Courses
        </button>
      </div>

      {/* TABS */}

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

      {/* SEARCH */}

      <SearchBar onSearch={setSearch} placeholder="Search courses..." />

      {renderContent()}
    </div>
  );
}
