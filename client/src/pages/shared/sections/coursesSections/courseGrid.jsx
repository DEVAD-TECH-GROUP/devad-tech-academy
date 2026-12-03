import { useNavigate } from "react-router-dom";
import CourseCard from "../../../../components/ui/courseUi/courseCard";

/**
 * Get MongoDB course ID.
 */
const getCourseId = (course) => {
  if (!course || typeof course !== "object") {
    return "";
  }

  return course._id || course.id || "";
};

export default function CourseGrid({
  filtered = [],
  categories = [],
  category,
  setCategory,
  onNavigate,
}) {
  const navigate = useNavigate();

  const safeFiltered = Array.isArray(filtered) ? filtered : [];

  const safeCategories = Array.isArray(categories) ? categories : [];

  /**
   * Navigate to course details using MongoDB ID.
   */
  const handleNavigation = (course) => {
    const courseId = getCourseId(course);

    if (!courseId) {
      console.error("Cannot navigate to course: missing course ID", course);
      return;
    }

    if (typeof onNavigate === "function") {
      onNavigate(courseId, course);
      return;
    }

    navigate(`/courses/${courseId}`);
  };

  return (
    <section className="px-6 pb-20 max-w-7xl mx-auto">
      {/* HEADER */}
      <div className="flex items-center justify-between mb-8 gap-6 flex-wrap">
        <h2 className="text-2xl font-bold">
          {safeFiltered.length}{" "}
          {safeFiltered.length === 1 ? "Course" : "Courses"} Available
        </h2>

        {safeCategories.length > 1 && (
          <div className="flex gap-2 flex-wrap">
            {safeCategories.slice(1).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  if (typeof setCategory !== "function") {
                    return;
                  }

                  setCategory(cat === category ? "All" : cat);
                }}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-all ${
                  category === cat
                    ? "bg-violet-600 border-violet-600 text-white"
                    : "border-slate-700 text-slate-400 hover:border-violet-500 hover:text-white"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* EMPTY STATE */}
      {safeFiltered.length === 0 ? (
        <div className="text-center py-20 text-slate-500">
          No courses match your filters. Try adjusting them.
        </div>
      ) : (
        /* COURSE CARDS */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {safeFiltered.map((course) => {
            const courseId = getCourseId(course);

            return (
              <CourseCard
                key={courseId || course?.slug || course?.title}
                course={{
                  ...course,
                  thumbnailUrl:
                    course?.thumbnail?.image?.url ||
                    (typeof course?.thumbnail === "string"
                      ? course.thumbnail
                      : ""),
                }}
                onNavigate={() => handleNavigation(course)}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
