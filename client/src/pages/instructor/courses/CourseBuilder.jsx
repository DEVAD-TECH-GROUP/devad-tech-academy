import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  HelpCircle,
  Loader2,
  Plus,
  PlayCircle,
  RefreshCw,
  Trash2,
  Upload,
  Video,
  X,
  Paperclip,
  File,
  Eye,
  Clock,
  Lock,
  Unlock,
  CheckCircle2,
  Circle,
  ExternalLink,
} from "lucide-react";
import { toast } from "react-hot-toast";

import { getCourse } from "../../../services/instructor/courseService";

import {
  getModules,
  createModule,
  updateModule,
  deleteModule,
  reorderModules,
} from "../../../services/instructor/moduleService";

import {
  getLessons,
  createLesson,
  updateLesson,
  deleteLesson,
  uploadVideo,
  uploadLessonResource,
} from "../../../services/instructor/lessonService";

import { deleteResource } from "../../../services/instructor/resourceService";

import Input from "../../../components/common/Input";
import Select from "../../../components/common/Select";
import Modal from "../../../components/common/Modal";
import { SkeletonCard } from "../../../components/common/Skeleton";

// ============================================================
// CONSTANTS
// ============================================================

const INITIAL_LESSON_FORM = {
  title: "",
  description: "",
  type: "video",
  duration: 0,
  content: "",
  notes: "",
  isFreePreview: false,
};

const INITIAL_MODULE_FORM = {
  title: "",
  description: "",
  order: 0,
  accessStage: 1,
  isPublished: false,
};

const LESSON_TYPES = [
  { value: "video", label: "Video" },
  { value: "text", label: "Text / Article" },
  { value: "quiz", label: "Quiz" },
  { value: "assignment", label: "Assignment" },
  { value: "live", label: "Live Class" },
];

const RESOURCE_TYPES = [
  { value: "pdf", label: "PDF" },
  { value: "slides", label: "Slides" },
  { value: "ebook", label: "E-book" },
  { value: "dataset", label: "Dataset" },
  { value: "template", label: "Template" },
  { value: "code", label: "Code / Source Files" },
  { value: "other", label: "Other" },
];

// ============================================================
// HELPERS
// ============================================================

const getLessonIcon = (type) => {
  switch (type) {
    case "video":
      return PlayCircle;
    case "text":
      return FileText;
    case "quiz":
      return HelpCircle;
    case "assignment":
      return BookOpen;
    case "live":
      return Video;
    default:
      return FileText;
  }
};

const getLessonDuration = (lesson) => {
  const duration = Number(lesson?.video?.duration ?? lesson?.duration ?? 0);

  return Number.isFinite(duration) && duration >= 0 ? duration : 0;
};

const getResponseData = (response) =>
  response?.data?.data ?? response?.data ?? response;

const getArrayData = (data, possibleKeys = []) => {
  if (Array.isArray(data)) return data;

  if (!data || typeof data !== "object") return [];

  for (const key of possibleKeys) {
    if (Array.isArray(data[key])) {
      return data[key];
    }
  }

  return [];
};

const getErrorMessage = (error, fallback) =>
  error?.response?.data?.message ||
  error?.response?.data?.error ||
  error?.message ||
  fallback;

const formatFileSize = (bytes) => {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) {
    return "Size unavailable";
  }

  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const formatDate = (date) => {
  if (!date) return "Not available";

  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) {
    return "Not available";
  }

  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const getResourceUrl = (resource) =>
  resource?.file?.url || resource?.url || resource?.fileUrl || null;

const getVideoExists = (lesson) =>
  Boolean(
    lesson?.video?.uploaded ||
    lesson?.video?.public_id ||
    lesson?.video?.url ||
    lesson?.video?.secure_url,
  );

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function CourseBuilder() {
  const { id } = useParams();
  const navigate = useNavigate();

  // ----------------------------------------------------------
  // COURSE STATE
  // ----------------------------------------------------------

  const [course, setCourse] = useState(null);
  const [modules, setModules] = useState([]);
  const [lessons, setLessons] = useState({});

  const [loading, setLoading] = useState(true);
  const [loadingLessons, setLoadingLessons] = useState({});
  const [expanded, setExpanded] = useState(null);

  // Full lesson details
  const [openedLessonId, setOpenedLessonId] = useState(null);

  // ----------------------------------------------------------
  // MODULE STATE
  // ----------------------------------------------------------

  const [addingModule, setAddingModule] = useState(false);
  const [savingModule, setSavingModule] = useState(false);

  const [editingModule, setEditingModule] = useState(null);
  const [moduleForm, setModuleForm] = useState(INITIAL_MODULE_FORM);
  const [savingModuleEdit, setSavingModuleEdit] = useState(false);

  const [deletingModule, setDeletingModule] = useState(null);
  const [reorderingModules, setReorderingModules] = useState(false);
  const [publishingModule, setPublishingModule] = useState(null);

  // ----------------------------------------------------------
  // LESSON STATE
  // ----------------------------------------------------------

  const [addingLesson, setAddingLesson] = useState(null);
  const [editingLesson, setEditingLesson] = useState(null);
  const [deletingLesson, setDeletingLesson] = useState(null);

  const [lessonForm, setLessonForm] = useState(INITIAL_LESSON_FORM);
  const [savingLesson, setSavingLesson] = useState(false);

  // ----------------------------------------------------------
  // VIDEO STATE
  // ----------------------------------------------------------

  const [uploadingVideo, setUploadingVideo] = useState(null);
  const [selectedVideo, setSelectedVideo] = useState(null);

  // ----------------------------------------------------------
  // RESOURCE STATE
  // ----------------------------------------------------------

  const [selectedResource, setSelectedResource] = useState(null);
  const [resourceName, setResourceName] = useState("");
  const [resourceDescription, setResourceDescription] = useState("");
  const [resourceType, setResourceType] = useState("");
  const [uploadingResource, setUploadingResource] = useState(false);
  const [deletingResource, setDeletingResource] = useState(null);

  // ==========================================================
  // COURSE ACCESS-STAGE OPTIONS
  // ==========================================================

  const accessStageOptions = useMemo(() => {
    const installments = course?.installments;

    if (
      course?.isFree ||
      !installments?.enabled ||
      Number(installments?.count) < 2
    ) {
      return [{ value: 1, label: "Stage 1" }];
    }

    return Array.from({ length: Number(installments.count) }, (_, index) => ({
      value: index + 1,
      label: `Stage ${index + 1}`,
    }));
  }, [course]);

  // ==========================================================
  // LOAD COURSE AND MODULES
  // ==========================================================

  const loadCourseBuilder = async () => {
    if (!id) return;

    try {
      setLoading(true);

      const [courseResponse, modulesResponse] = await Promise.all([
        getCourse(id),
        getModules(id),
      ]);

      const courseData = getResponseData(courseResponse);
      const moduleData = getResponseData(modulesResponse);

      const loadedCourse =
        courseData?.course || courseData?.data?.course || courseData;

      const loadedModules = getArrayData(moduleData, [
        "modules",
        "results",
        "items",
      ]);

      setCourse(loadedCourse || null);

      const sortedModules = [...loadedModules].sort(
        (a, b) => Number(a.order || 0) - Number(b.order || 0),
      );

      setModules(sortedModules);

      // Preserve lessons already populated by the backend.
      setLessons((current) => {
        const next = { ...current };

        sortedModules.forEach((module) => {
          if (
            Array.isArray(module.lessons) &&
            !Object.prototype.hasOwnProperty.call(next, module._id)
          ) {
            next[module._id] = module.lessons;
          }
        });

        return next;
      });
    } catch (error) {
      console.error("COURSE BUILDER LOAD ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to load course"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCourseBuilder();

    // The course ID determines the data being loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ==========================================================
  // LOAD LESSONS
  // ==========================================================

  const loadLessons = async (moduleId, force = false) => {
    if (!moduleId) return;

    if (!force && Object.prototype.hasOwnProperty.call(lessons, moduleId)) {
      return;
    }

    try {
      setLoadingLessons((current) => ({
        ...current,
        [moduleId]: true,
      }));

      const response = await getLessons(moduleId);
      const data = getResponseData(response);

      const loadedLessons = getArrayData(data, ["lessons", "results", "items"]);

      const sortedLessons = [...loadedLessons].sort(
        (a, b) => Number(a.order || 0) - Number(b.order || 0),
      );

      setLessons((current) => ({
        ...current,
        [moduleId]: sortedLessons,
      }));

      // Keep the currently edited lesson synchronized with fresh data.
      setEditingLesson((current) => {
        if (!current || current.moduleId !== moduleId) {
          return current;
        }

        const updatedLesson = sortedLessons.find(
          (item) => item._id === current.lesson?._id,
        );

        if (!updatedLesson) return current;

        return {
          ...current,
          lesson: updatedLesson,
        };
      });
    } catch (error) {
      console.error("LOAD LESSONS ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to load lessons"));
    } finally {
      setLoadingLessons((current) => ({
        ...current,
        [moduleId]: false,
      }));
    }
  };

  const handleExpand = async (moduleId) => {
    if (expanded === moduleId) {
      setExpanded(null);
      return;
    }

    setExpanded(moduleId);
    await loadLessons(moduleId);
  };

  // ==========================================================
  // ADD MODULE
  // ==========================================================

  const handleOpenAddModule = () => {
    setEditingModule(null);

    setModuleForm({
      ...INITIAL_MODULE_FORM,
      order: modules.length,
    });

    setAddingModule(true);
  };

  const handleAddModule = async () => {
    const title = moduleForm.title.trim();
    const description = moduleForm.description.trim();
    const order = Number(moduleForm.order);
    const accessStage = Number(moduleForm.accessStage);

    if (!title) {
      toast.error("Module title is required");
      return;
    }

    if (title.length > 100) {
      toast.error("Module title cannot exceed 100 characters");
      return;
    }

    if (description.length > 500) {
      toast.error("Module description cannot exceed 500 characters");
      return;
    }

    if (!Number.isInteger(order) || order < 0) {
      toast.error("Module order must be a non-negative integer");
      return;
    }

    if (!Number.isInteger(accessStage) || accessStage < 1) {
      toast.error("Select a valid access stage");
      return;
    }

    try {
      setSavingModule(true);

      await createModule(id, {
        title,
        description: description || null,
        order,
        accessStage,
        isPublished: Boolean(moduleForm.isPublished),
      });

      setAddingModule(false);
      setModuleForm(INITIAL_MODULE_FORM);

      await loadCourseBuilder();

      toast.success("Module added successfully");
    } catch (error) {
      console.error("CREATE MODULE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to add module"));
    } finally {
      setSavingModule(false);
    }
  };

  // ==========================================================
  // EDIT MODULE
  // ==========================================================

  const getModuleFormData = (module = {}) => ({
    title: module.title || "",
    description: module.description || "",
    order: Number(module.order ?? 0),
    accessStage: Number(module.accessStage || 1),
    isPublished: Boolean(module.isPublished),
  });

  const handleOpenEditModule = (module) => {
    setEditingModule(module);
    setModuleForm(getModuleFormData(module));
  };

  const handleCloseEditModule = () => {
    if (savingModuleEdit) return;

    setEditingModule(null);
    setModuleForm(INITIAL_MODULE_FORM);
  };

  const handleUpdateModule = async () => {
    const title = moduleForm.title.trim();
    const description = moduleForm.description.trim();
    const order = Number(moduleForm.order);
    const accessStage = Number(moduleForm.accessStage);

    if (!title) {
      toast.error("Module title is required");
      return;
    }

    if (title.length > 100) {
      toast.error("Module title cannot exceed 100 characters");
      return;
    }

    if (description.length > 500) {
      toast.error("Module description cannot exceed 500 characters");
      return;
    }

    if (!Number.isInteger(order) || order < 0) {
      toast.error("Module order must be a non-negative integer");
      return;
    }

    if (!Number.isInteger(accessStage) || accessStage < 1) {
      toast.error("Select a valid access stage");
      return;
    }

    if (!editingModule?._id) return;

    try {
      setSavingModuleEdit(true);

      const response = await updateModule(id, editingModule._id, {
        title,
        description: description || null,
        order,
        accessStage,
        isPublished: Boolean(moduleForm.isPublished),
      });

      const data = getResponseData(response);
      const updatedModule = data?.module || data;

      if (!updatedModule?._id) {
        throw new Error("The server did not return the updated module");
      }

      setModules((current) =>
        current
          .map((item) =>
            item._id === editingModule._id
              ? { ...item, ...updatedModule }
              : item,
          )
          .sort((a, b) => {
            const difference = Number(a.order || 0) - Number(b.order || 0);

            return (
              difference ||
              new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
            );
          }),
      );

      setEditingModule(null);
      setModuleForm(INITIAL_MODULE_FORM);

      toast.success("Module updated successfully");
    } catch (error) {
      console.error("UPDATE MODULE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to update module"));
    } finally {
      setSavingModuleEdit(false);
    }
  };

  // ==========================================================
  // PUBLISH MODULE (quick checkbox for unpublished modules)
  // ==========================================================

  const handlePublishModule = async (module) => {
    if (!module?._id || publishingModule) return;

    try {
      setPublishingModule(module._id);

      const response = await updateModule(id, module._id, {
        title: module.title,
        description: module.description || null,
        order: Number(module.order ?? 0),
        accessStage: Number(module.accessStage || 1),
        isPublished: true,
      });

      const data = getResponseData(response);
      const updatedModule = data?.module || data;

      setModules((current) =>
        current.map((item) =>
          item._id === module._id
            ? {
                ...item,
                ...(updatedModule?._id ? updatedModule : {}),
                isPublished: true,
              }
            : item,
        ),
      );

      toast.success("Module published");
    } catch (error) {
      console.error("PUBLISH MODULE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to publish module"));
    } finally {
      setPublishingModule(null);
    }
  };

  // ==========================================================
  // DELETE MODULE
  // ==========================================================

  const handleDeleteModule = async (moduleId) => {
    const module = modules.find((item) => item._id === moduleId);

    const confirmed = window.confirm(
      `Delete "${module?.title || "this module"}"?\n\nThe backend only allows deletion when the module has no lessons and the course has no enrollments.`,
    );

    if (!confirmed) return;

    try {
      setDeletingModule(moduleId);

      await deleteModule(id, moduleId);

      setModules((current) => current.filter((item) => item._id !== moduleId));

      setLessons((current) => {
        const next = { ...current };
        delete next[moduleId];
        return next;
      });

      if (expanded === moduleId) {
        setExpanded(null);
      }

      if (editingLesson?.moduleId === moduleId) {
        setEditingLesson(null);
      }

      setOpenedLessonId(null);

      toast.success("Module deleted successfully");
    } catch (error) {
      console.error("DELETE MODULE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to delete module"));
    } finally {
      setDeletingModule(null);
    }
  };

  // ==========================================================
  // REORDER MODULES
  // ==========================================================

  const handleMoveModule = async (moduleIndex, direction) => {
    const newIndex = moduleIndex + direction;

    if (newIndex < 0 || newIndex >= modules.length || reorderingModules) {
      return;
    }

    const reordered = [...modules];
    const [movedModule] = reordered.splice(moduleIndex, 1);

    reordered.splice(newIndex, 0, movedModule);

    try {
      setReorderingModules(true);

      const response = await reorderModules(
        id,
        reordered.map((module) => ({
          _id: module._id,
        })),
      );

      const data = getResponseData(response);

      const returnedModules = getArrayData(data, ["modules"]);

      if (returnedModules.length > 0) {
        setModules(returnedModules);
      } else if (Array.isArray(data)) {
        setModules(data);
      } else {
        setModules(
          reordered.map((module, index) => ({
            ...module,
            order: index,
          })),
        );
      }

      toast.success("Module order updated");
    } catch (error) {
      console.error("REORDER MODULES ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to reorder modules"));
    } finally {
      setReorderingModules(false);
    }
  };

  // ==========================================================
  // LESSON FORM HELPERS
  // ==========================================================

  const resetLessonForm = () => {
    setLessonForm(INITIAL_LESSON_FORM);
    setSelectedVideo(null);
    setSelectedResource(null);
    setResourceName("");
    setResourceDescription("");
    setResourceType("");
  };

  const handleOpenAddLesson = (moduleId) => {
    resetLessonForm();
    setEditingLesson(null);
    setAddingLesson(moduleId);
  };

  const handleOpenEditLesson = (moduleId, lesson) => {
    setAddingLesson(null);

    setEditingLesson({
      moduleId,
      lesson,
    });

    setLessonForm({
      title: lesson?.title || "",
      description: lesson?.description || "",
      type: lesson?.type || "video",
      duration: getLessonDuration(lesson),
      content: lesson?.content || "",
      notes: lesson?.notes || "",
      isFreePreview: Boolean(lesson?.isFreePreview),
    });

    setSelectedVideo(null);
    setSelectedResource(null);
    setResourceName("");
    setResourceDescription("");
    setResourceType("");
  };

  const handleCloseLessonModal = () => {
    if (savingLesson || uploadingVideo || uploadingResource) {
      return;
    }

    setAddingLesson(null);
    setEditingLesson(null);
    resetLessonForm();
  };

  // ==========================================================
  // CREATE LESSON
  // ==========================================================

  const handleAddLesson = async () => {
    if (!addingLesson) {
      toast.error("Select a module first");
      return;
    }

    const title = lessonForm.title.trim();
    const duration = Number(lessonForm.duration);

    if (title.length < 3) {
      toast.error("Lesson title must contain at least 3 characters");
      return;
    }

    if (title.length > 150) {
      toast.error("Lesson title cannot exceed 150 characters");
      return;
    }

    if (!Number.isFinite(duration) || duration < 0) {
      toast.error("Duration must be a valid non-negative number");
      return;
    }

    const currentLessons = lessons[addingLesson] || [];

    try {
      setSavingLesson(true);

      await createLesson(addingLesson, {
        title,
        description: lessonForm.description.trim(),
        type: lessonForm.type,
        duration,
        content: lessonForm.content,
        notes: lessonForm.notes,
        isFreePreview: Boolean(lessonForm.isFreePreview),
        order: currentLessons.length,
      });

      await loadLessons(addingLesson, true);

      setModules((current) =>
        current.map((module) =>
          module._id === addingLesson
            ? {
                ...module,
                totalLessons: Number(module.totalLessons || 0) + 1,
              }
            : module,
        ),
      );

      setAddingLesson(null);
      resetLessonForm();

      toast.success("Lesson added successfully");
    } catch (error) {
      console.error("CREATE LESSON ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to add lesson"));
    } finally {
      setSavingLesson(false);
    }
  };

  // ==========================================================
  // UPDATE LESSON
  // ==========================================================

  const handleUpdateLesson = async () => {
    if (!editingLesson) return;

    const { moduleId, lesson } = editingLesson;
    const title = lessonForm.title.trim();
    const duration = Number(lessonForm.duration);

    if (title.length < 3) {
      toast.error("Lesson title must contain at least 3 characters");
      return;
    }

    if (title.length > 150) {
      toast.error("Lesson title cannot exceed 150 characters");
      return;
    }

    if (!Number.isFinite(duration) || duration < 0) {
      toast.error("Duration must be a valid non-negative number");
      return;
    }

    try {
      setSavingLesson(true);

      await updateLesson(moduleId, lesson._id, {
        title,
        description: lessonForm.description,
        type: lessonForm.type,
        duration,
        content: lessonForm.content,
        notes: lessonForm.notes,
        isFreePreview: Boolean(lessonForm.isFreePreview),
      });

      await loadLessons(moduleId, true);

      setEditingLesson(null);
      resetLessonForm();

      toast.success("Lesson updated successfully");
    } catch (error) {
      console.error("UPDATE LESSON ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to update lesson"));
    } finally {
      setSavingLesson(false);
    }
  };

  // ==========================================================
  // DELETE LESSON
  // ==========================================================

  const handleDeleteLesson = async (moduleId, lessonId) => {
    const moduleLessons = lessons[moduleId] || [];

    const lesson = moduleLessons.find((item) => item._id === lessonId);

    const confirmed = window.confirm(
      `Delete "${lesson?.title || "this lesson"}"?\n\nThe backend may prevent deletion if the course has enrollments or this lesson has student progress.`,
    );

    if (!confirmed) return;

    try {
      setDeletingLesson(lessonId);

      await deleteLesson(moduleId, lessonId);

      setLessons((current) => ({
        ...current,
        [moduleId]: (current[moduleId] || []).filter(
          (item) => item._id !== lessonId,
        ),
      }));

      setModules((current) =>
        current.map((module) =>
          module._id === moduleId
            ? {
                ...module,
                totalLessons: Math.max(0, Number(module.totalLessons || 0) - 1),
              }
            : module,
        ),
      );

      if (openedLessonId === lessonId) {
        setOpenedLessonId(null);
      }

      if (editingLesson?.lesson?._id === lessonId) {
        setEditingLesson(null);
      }

      toast.success("Lesson deleted successfully");
    } catch (error) {
      console.error("DELETE LESSON ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to delete lesson"));
    } finally {
      setDeletingLesson(null);
    }
  };

  // ==========================================================
  // VIDEO SELECTION
  // ==========================================================

  const handleVideoSelect = (event) => {
    const file = event.target.files?.[0];

    if (!file) return;

    const allowedExtensions = /\.(mp4|mov|avi|mkv)$/i;

    if (!file.type.startsWith("video/") || !allowedExtensions.test(file.name)) {
      toast.error("Choose a supported video file: MP4, MOV, AVI or MKV");

      event.target.value = "";
      return;
    }

    setSelectedVideo(file);

    const videoElement = document.createElement("video");
    const objectUrl = window.URL.createObjectURL(file);

    videoElement.preload = "metadata";

    videoElement.onloadedmetadata = () => {
      window.URL.revokeObjectURL(objectUrl);

      const duration = Math.round(videoElement.duration / 60);

      if (Number.isFinite(duration) && duration >= 0) {
        setLessonForm((current) => ({
          ...current,
          duration,
        }));
      }
    };

    videoElement.onerror = () => {
      window.URL.revokeObjectURL(objectUrl);
    };

    videoElement.src = objectUrl;
  };

  // ==========================================================
  // VIDEO UPLOAD
  // ==========================================================

  const handleUploadVideo = async () => {
    if (!selectedVideo || !editingLesson?.lesson?._id) {
      toast.error("Save the lesson and select a video first");
      return;
    }

    const lessonId = editingLesson.lesson._id;
    const moduleId = editingLesson.moduleId;

    try {
      setUploadingVideo(lessonId);

      const formData = new FormData();

      formData.append("video", selectedVideo);
      formData.append("duration", String(lessonForm.duration || 0));

      await uploadVideo(lessonId, formData);

      await loadLessons(moduleId, true);

      setSelectedVideo(null);

      toast.success("Video uploaded successfully");
    } catch (error) {
      console.error("UPLOAD VIDEO ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to upload video"));
    } finally {
      setUploadingVideo(null);
    }
  };

  // ==========================================================
  // RESOURCE SELECTION
  // ==========================================================

  const handleResourceSelect = (event) => {
    const file = event.target.files?.[0];

    if (!file) return;

    const allowedExtensions = /\.(pdf|doc|docx|ppt|pptx|zip|tar|gz)$/i;

    if (!allowedExtensions.test(file.name)) {
      toast.error(
        "Choose a supported resource: PDF, DOC, DOCX, PPT, PPTX or archive",
      );

      event.target.value = "";
      return;
    }

    setSelectedResource(file);

    if (!resourceName.trim()) {
      setResourceName(file.name.replace(/\.[^/.]+$/, ""));
    }
  };

  // ==========================================================
  // UPLOAD LESSON RESOURCE
  // ==========================================================

  const handleUploadResource = async () => {
    if (!editingLesson?.lesson?._id) {
      toast.error("Save the lesson before uploading resources");
      return;
    }

    if (!selectedResource) {
      toast.error("Choose a resource file first");
      return;
    }

    const name = resourceName.trim();

    if (!name) {
      toast.error("Resource name is required");
      return;
    }

    if (name.length > 100) {
      toast.error("Resource name cannot exceed 100 characters");
      return;
    }

    if (resourceDescription.trim().length > 300) {
      toast.error("Resource description cannot exceed 300 characters");
      return;
    }

    try {
      setUploadingResource(true);

      const formData = new FormData();

      formData.append("resource", selectedResource);
      formData.append("name", name);

      if (resourceDescription.trim()) {
        formData.append("description", resourceDescription.trim());
      }

      if (resourceType) {
        formData.append("type", resourceType);
      }

      await uploadLessonResource(editingLesson.lesson._id, formData);

      await loadLessons(editingLesson.moduleId, true);

      setSelectedResource(null);
      setResourceName("");
      setResourceDescription("");
      setResourceType("");

      toast.success("Resource uploaded successfully");
    } catch (error) {
      console.error("UPLOAD RESOURCE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to upload resource"));
    } finally {
      setUploadingResource(false);
    }
  };

  // ==========================================================
  // DELETE LESSON RESOURCE
  // ==========================================================

  const handleDeleteResource = async (resourceId) => {
    if (!resourceId || !editingLesson?.moduleId) return;

    const confirmed = window.confirm(
      "Delete this lesson resource? Students will no longer be able to access it.",
    );

    if (!confirmed) return;

    try {
      setDeletingResource(resourceId);

      await deleteResource(resourceId);

      await loadLessons(editingLesson.moduleId, true);

      toast.success("Resource deleted successfully");
    } catch (error) {
      console.error("DELETE RESOURCE ERROR:", error);
      toast.error(getErrorMessage(error, "Failed to delete resource"));
    } finally {
      setDeletingResource(null);
    }
  };

  // ==========================================================
  // LOADING STATE
  // ==========================================================

  if (loading) {
    return (
      <div className="space-y-4 fi">
        {[...Array(3)].map((_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }

  // ==========================================================
  // COURSE NOT FOUND
  // ==========================================================

  if (!course) {
    return (
      <div className="min-h-[400px] flex items-center justify-center">
        <div className="text-center">
          <BookOpen className="w-10 h-10 text-muted mx-auto mb-3" />

          <h2 className="text-sm font-semibold text-text">Course not found</h2>

          <p className="text-xs text-muted mt-1">
            The course may have been deleted or you may not have access to it.
          </p>

          <button
            type="button"
            onClick={() => navigate("/instructor/courses")}
            className="mt-4 inline-flex items-center gap-2 bg-orange hover:bg-orange/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Courses
          </button>
        </div>
      </div>
    );
  }

  // ==========================================================
  // CURRENT EDITING DATA
  // ==========================================================

  const currentEditingLesson = editingLesson?.lesson || null;

  const currentEditingResources = Array.isArray(currentEditingLesson?.resources)
    ? currentEditingLesson.resources
    : [];

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <div className="space-y-5 fi">
      {/* ======================================================
          HEADER
      ====================================================== */}

      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate("/instructor/courses")}
            className="inline-flex items-center gap-1.5 text-muted hover:text-text transition text-sm shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Courses
          </button>

          <div className="h-5 w-px bg-border" />

          <div className="min-w-0">
            <h1 className="dsp text-xl font-bold text-text truncate">
              {course.title}
            </h1>

            {course.subtitle && (
              <p className="text-xs text-muted mt-0.5 truncate max-w-xl">
                {course.subtitle}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenAddModule}
          className="inline-flex items-center gap-2 text-xs bg-orange/10 text-orange border border-orange/20 px-3.5 py-2 rounded-xl hover:bg-orange/20 transition shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Module
        </button>
      </div>

      {/* ======================================================
          COURSE CONTENT
      ====================================================== */}

      <div className="bg-surface border border-border rounded-2xl overflow-visible">
        <div className="flex items-center justify-between gap-4 p-4 border-b border-border">
          <div>
            <h2 className="dsp text-sm font-bold text-text">Course Content</h2>

            <p className="text-xs text-muted mt-1">
              Build and organize your course modules and lessons.
            </p>
          </div>

          <div className="text-xs text-muted">
            {modules.length} {modules.length === 1 ? "module" : "modules"}
          </div>
        </div>

        {/* EMPTY MODULE STATE */}

        {modules.length === 0 ? (
          <div className="py-14 px-5 text-center">
            <div className="w-12 h-12 rounded-2xl bg-orange/10 border border-orange/20 flex items-center justify-center mx-auto mb-4">
              <BookOpen className="w-5 h-5 text-orange" />
            </div>

            <h3 className="text-sm font-semibold text-text">No modules yet</h3>

            <p className="text-xs text-muted mt-1.5 max-w-sm mx-auto">
              Start building your course by adding your first module.
            </p>

            <button
              type="button"
              onClick={handleOpenAddModule}
              className="inline-flex items-center gap-2 mt-5 bg-orange hover:bg-orange/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
            >
              <Plus className="w-4 h-4" />
              Add First Module
            </button>
          </div>
        ) : (
          <div className="p-3 space-y-2">
            {modules.map((module, index) => {
              const isExpanded = expanded === module._id;

              const moduleLessons =
                lessons[module._id] ??
                (Array.isArray(module.lessons) ? module.lessons : []);

              const isLoadingLessons = Boolean(loadingLessons[module._id]);

              const isDeletingModule = deletingModule === module._id;

              const isPublishingModule = publishingModule === module._id;

              return (
                <div
                  key={module._id}
                  className="border border-border rounded-xl overflow-visible bg-surface"
                >
                  {/* MODULE HEADER */}

                  <div
                    className={`flex items-center justify-between gap-3 p-3 transition ${
                      isExpanded ? "bg-surfaceHigh" : "hover:bg-surfaceHigh"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleExpand(module._id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="w-6 h-6 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-muted" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-muted" />
                        )}
                      </span>

                      <span className="w-7 h-7 rounded-lg bg-orange/10 text-orange border border-orange/20 flex items-center justify-center text-[10px] font-bold shrink-0">
                        {String(index + 1).padStart(2, "0")}
                      </span>

                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-text truncate">
                          {module.title}
                        </span>

                        <span className="block text-[10px] text-muted mt-0.5">
                          {module.totalLessons ?? moduleLessons.length ?? 0}{" "}
                          {Number(
                            module.totalLessons ?? moduleLessons.length ?? 0,
                          ) === 1
                            ? "lesson"
                            : "lessons"}
                          {" · "}
                          Stage {module.accessStage || 1}
                        </span>
                      </span>
                    </button>

                    {/* PUBLISH STATUS / CHECKBOX */}

                    {module.isPublished ? (
                      <span className="inline-flex items-center gap-1 text-[10px] text-green-400 shrink-0 px-2">
                        <CheckCircle2 className="w-3 h-3" />
                        <span className="hidden sm:inline">Published</span>
                      </span>
                    ) : (
                      <label
                        title="Publish this module"
                        className={`inline-flex items-center gap-1.5 text-[10px] text-muted hover:text-orange hover:bg-orange/10 transition px-2 py-1.5 rounded-lg shrink-0 ${
                          isPublishingModule
                            ? "opacity-60 cursor-not-allowed"
                            : "cursor-pointer"
                        }`}
                      >
                        {isPublishingModule ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <input
                            type="checkbox"
                            checked={false}
                            disabled={Boolean(publishingModule)}
                            onChange={() => handlePublishModule(module)}
                            className="h-3.5 w-3.5 accent-orange cursor-pointer"
                          />
                        )}

                        <span className="hidden sm:inline">Publish</span>
                      </label>
                    )}

                    {/* MODULE REORDER */}

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="Move module up"
                        disabled={index === 0 || reorderingModules}
                        onClick={() => handleMoveModule(index, -1)}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-surface disabled:opacity-30 disabled:cursor-not-allowed transition"
                      >
                        {reorderingModules ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowUp className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        title="Move module down"
                        disabled={
                          index === modules.length - 1 || reorderingModules
                        }
                        onClick={() => handleMoveModule(index, 1)}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-surface disabled:opacity-30 disabled:cursor-not-allowed transition"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* EDIT MODULE */}

                    <button
                      type="button"
                      onClick={() => handleOpenEditModule(module)}
                      className="inline-flex items-center gap-1.5 text-muted hover:text-orange transition text-xs px-2 py-1.5 rounded-lg hover:bg-orange/10 shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Edit</span>
                    </button>

                    {/* DELETE MODULE */}

                    <button
                      type="button"
                      disabled={isDeletingModule}
                      onClick={() => handleDeleteModule(module._id)}
                      className="inline-flex items-center gap-1.5 text-muted hover:text-red disabled:opacity-50 disabled:cursor-not-allowed transition text-xs px-2 py-1.5 rounded-lg hover:bg-red/10 shrink-0"
                    >
                      {isDeletingModule ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}

                      <span className="hidden sm:inline">Delete</span>
                    </button>
                  </div>

                  {/* ==================================================
                      MODULE LESSONS
                  ================================================== */}

                  {isExpanded && (
                    <div className="border-t border-border bg-surfaceHigh/60 p-3">
                      {isLoadingLessons ? (
                        <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Loading lessons...
                        </div>
                      ) : moduleLessons.length === 0 ? (
                        <div className="py-8 text-center">
                          <FileText className="w-7 h-7 text-muted mx-auto mb-2" />

                          <p className="text-xs text-muted">
                            No lessons in this module yet.
                          </p>

                          <button
                            type="button"
                            onClick={() => handleOpenAddLesson(module._id)}
                            className="inline-flex items-center gap-1.5 mt-3 text-xs text-orange hover:text-orange/80 transition"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Lesson
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {moduleLessons.map((lesson, lessonIndex) => {
                            const LessonIcon = getLessonIcon(lesson.type);

                            const duration = getLessonDuration(lesson);

                            const isDeleting = deletingLesson === lesson._id;

                            const isOpened = openedLessonId === lesson._id;

                            const hasVideo = getVideoExists(lesson);

                            const resourceCount = Array.isArray(
                              lesson.resources,
                            )
                              ? lesson.resources.length
                              : 0;

                            return (
                              <div key={lesson._id} className="space-y-1.5">
                                {/* LESSON ROW */}

                                <div className="group flex items-center gap-3 p-2.5 rounded-xl border border-transparent hover:border-border hover:bg-surface transition">
                                  <div className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0">
                                    <LessonIcon className="w-4 h-4 text-muted" />
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                      <span className="text-[10px] text-muted shrink-0">
                                        {lessonIndex + 1}.
                                      </span>

                                      <span className="text-xs font-medium text-text truncate">
                                        {lesson.title}
                                      </span>

                                      {hasVideo && lesson.type === "video" && (
                                        <span className="text-[9px] text-green-400 shrink-0">
                                          Video uploaded
                                        </span>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                      <span className="text-[10px] text-muted capitalize">
                                        {lesson.type}
                                      </span>

                                      <span className="w-1 h-1 rounded-full bg-muted" />

                                      <span className="text-[10px] text-muted">
                                        {duration}m
                                      </span>

                                      {resourceCount > 0 && (
                                        <>
                                          <span className="w-1 h-1 rounded-full bg-muted" />

                                          <span className="text-[10px] text-muted">
                                            {resourceCount}{" "}
                                            {resourceCount === 1
                                              ? "resource"
                                              : "resources"}
                                          </span>
                                        </>
                                      )}

                                      {lesson.isFreePreview && (
                                        <>
                                          <span className="w-1 h-1 rounded-full bg-muted" />

                                          <span className="text-[10px] text-orange">
                                            Free Preview
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  </div>

                                  {/* LESSON ACTIONS */}

                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpenedLessonId((current) =>
                                          current === lesson._id
                                            ? null
                                            : lesson._id,
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 justify-center px-2 h-7 rounded-lg text-[10px] transition ${
                                        isOpened
                                          ? "bg-orange/10 text-orange"
                                          : "text-muted hover:text-orange hover:bg-orange/10"
                                      }`}
                                      title={
                                        isOpened
                                          ? "Close lesson details"
                                          : "Open lesson details"
                                      }
                                    >
                                      <Eye className="w-3.5 h-3.5" />

                                      <span className="hidden sm:inline">
                                        {isOpened ? "Close" : "Open"}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenEditLesson(module._id, lesson)
                                      }
                                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-muted hover:text-text hover:bg-surfaceHigh transition"
                                      title="Edit lesson"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() =>
                                        handleDeleteLesson(
                                          module._id,
                                          lesson._id,
                                        )
                                      }
                                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-muted hover:text-red hover:bg-red/10 disabled:opacity-50 transition"
                                      title="Delete lesson"
                                    >
                                      {isDeleting ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Trash2 className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>

                                {/* ==================================================
                                      FULL LESSON DETAILS
                                  ================================================== */}

                                {isOpened && (
                                  <div className="ml-0 sm:ml-11 rounded-xl border border-border bg-surface p-4 space-y-4">
                                    {/* DETAILS HEADER */}

                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <h3 className="text-sm font-semibold text-text">
                                            {lesson.title}
                                          </h3>

                                          <span className="text-[9px] px-2 py-1 rounded-md bg-orange/10 text-orange border border-orange/20 capitalize">
                                            {lesson.type}
                                          </span>
                                        </div>

                                        <p className="text-[10px] text-muted mt-1">
                                          Lesson {lessonIndex + 1}
                                        </p>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => setOpenedLessonId(null)}
                                        className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-text hover:bg-surfaceHigh shrink-0"
                                        title="Close details"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>

                                    {/* LESSON DESCRIPTION */}

                                    <div>
                                      <p className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1.5">
                                        Description
                                      </p>

                                      <p className="text-xs text-text whitespace-pre-wrap leading-relaxed">
                                        {lesson.description ||
                                          "No description provided."}
                                      </p>
                                    </div>

                                    {/* LESSON METADATA */}

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                      <div className="rounded-lg border border-border bg-surfaceHigh/50 p-2.5">
                                        <div className="flex items-center gap-1.5 text-muted mb-1">
                                          <Clock className="w-3 h-3" />
                                          <span className="text-[9px]">
                                            Duration
                                          </span>
                                        </div>

                                        <p className="text-xs font-medium text-text">
                                          {duration} minutes
                                        </p>
                                      </div>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/50 p-2.5">
                                        <div className="flex items-center gap-1.5 text-muted mb-1">
                                          <BookOpen className="w-3 h-3" />
                                          <span className="text-[9px]">
                                            Order
                                          </span>
                                        </div>

                                        <p className="text-xs font-medium text-text">
                                          {lesson.order ?? lessonIndex}
                                        </p>
                                      </div>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/50 p-2.5">
                                        <div className="flex items-center gap-1.5 text-muted mb-1">
                                          {lesson.isFreePreview ? (
                                            <Unlock className="w-3 h-3" />
                                          ) : (
                                            <Lock className="w-3 h-3" />
                                          )}

                                          <span className="text-[9px]">
                                            Access
                                          </span>
                                        </div>

                                        <p className="text-xs font-medium text-text">
                                          {lesson.isFreePreview
                                            ? "Free Preview"
                                            : "Restricted"}
                                        </p>
                                      </div>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/50 p-2.5">
                                        <div className="flex items-center gap-1.5 text-muted mb-1">
                                          {lesson.isPublished ? (
                                            <CheckCircle2 className="w-3 h-3" />
                                          ) : (
                                            <Circle className="w-3 h-3" />
                                          )}

                                          <span className="text-[9px]">
                                            Publication
                                          </span>
                                        </div>

                                        <p className="text-xs font-medium text-text">
                                          {lesson.isPublished
                                            ? "Published"
                                            : "Not published"}
                                        </p>
                                      </div>
                                    </div>

                                    {/* LESSON CONTENT */}

                                    <div>
                                      <p className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1.5">
                                        Lesson Content
                                      </p>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/40 p-3">
                                        <p className="text-xs text-text whitespace-pre-wrap leading-relaxed">
                                          {lesson.content ||
                                            "No lesson content provided."}
                                        </p>
                                      </div>
                                    </div>

                                    {/* INSTRUCTOR NOTES */}

                                    <div>
                                      <p className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1.5">
                                        Instructor Notes
                                      </p>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/40 p-3">
                                        <p className="text-xs text-text whitespace-pre-wrap leading-relaxed">
                                          {lesson.notes ||
                                            "No instructor notes provided."}
                                        </p>
                                      </div>
                                    </div>

                                    {/* VIDEO DETAILS */}

                                    <div>
                                      <div className="flex items-center justify-between gap-2 mb-2">
                                        <p className="text-[10px] font-semibold text-muted uppercase tracking-wide">
                                          Lesson Video
                                        </p>

                                        {hasVideo ? (
                                          <span className="inline-flex items-center gap-1 text-[9px] text-green-400">
                                            <CheckCircle2 className="w-3 h-3" />
                                            Uploaded
                                          </span>
                                        ) : (
                                          <span className="text-[9px] text-muted">
                                            Not uploaded
                                          </span>
                                        )}
                                      </div>

                                      <div className="rounded-lg border border-border bg-surfaceHigh/40 p-3">
                                        {hasVideo ? (
                                          <div className="flex items-center gap-2">
                                            <Video className="w-5 h-5 text-orange shrink-0" />

                                            <div className="min-w-0 flex-1">
                                              <p className="text-xs font-medium text-text">
                                                Video attached
                                              </p>

                                              <p className="text-[10px] text-muted mt-0.5">
                                                {lesson.video?.duration
                                                  ? `${lesson.video.duration} minutes`
                                                  : "Video duration not available"}
                                              </p>
                                            </div>

                                            {getResourceUrl({
                                              url:
                                                lesson.video?.url ||
                                                lesson.video?.secure_url,
                                            }) && (
                                              <a
                                                href={
                                                  lesson.video.url ||
                                                  lesson.video.secure_url
                                                }
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 text-[10px] text-orange hover:underline"
                                              >
                                                Open
                                                <ExternalLink className="w-3 h-3" />
                                              </a>
                                            )}
                                          </div>
                                        ) : (
                                          <p className="text-xs text-muted">
                                            No video has been uploaded for this
                                            lesson.
                                          </p>
                                        )}

                                        {hasVideo &&
                                          !lesson.video?.url &&
                                          !lesson.video?.secure_url && (
                                            <p className="text-[10px] text-muted mt-2">
                                              Playback is handled through the
                                              secure video player.
                                            </p>
                                          )}
                                      </div>
                                    </div>

                                    {/* RESOURCES */}

                                    <div>
                                      <div className="flex items-center justify-between gap-2 mb-2">
                                        <p className="text-[10px] font-semibold text-muted uppercase tracking-wide">
                                          Lesson Resources
                                        </p>

                                        <span className="text-[9px] text-muted">
                                          {resourceCount}{" "}
                                          {resourceCount === 1
                                            ? "resource"
                                            : "resources"}
                                        </span>
                                      </div>

                                      {resourceCount > 0 ? (
                                        <div className="space-y-2">
                                          {lesson.resources.map((resource) => {
                                            const resourceUrl =
                                              getResourceUrl(resource);

                                            return (
                                              <div
                                                key={resource._id}
                                                className="flex items-center gap-2 rounded-lg border border-border bg-surfaceHigh/40 p-2.5"
                                              >
                                                <File className="w-4 h-4 text-orange shrink-0" />

                                                <div className="min-w-0 flex-1">
                                                  <p className="text-xs font-medium text-text truncate">
                                                    {resource.name ||
                                                      "Untitled resource"}
                                                  </p>

                                                  <p className="text-[10px] text-muted mt-0.5">
                                                    {resource.type ||
                                                      "Resource"}
                                                    {resource.file?.size
                                                      ? ` · ${formatFileSize(resource.file.size)}`
                                                      : ""}
                                                  </p>

                                                  {resource.description && (
                                                    <p className="text-[10px] text-muted mt-1">
                                                      {resource.description}
                                                    </p>
                                                  )}
                                                </div>

                                                {resourceUrl ? (
                                                  <a
                                                    href={resourceUrl}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="inline-flex items-center gap-1 text-[10px] text-orange hover:underline shrink-0"
                                                  >
                                                    Open
                                                    <ExternalLink className="w-3 h-3" />
                                                  </a>
                                                ) : (
                                                  <span className="text-[9px] text-muted shrink-0">
                                                    No link
                                                  </span>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <div className="rounded-lg border border-dashed border-border p-3">
                                          <p className="text-xs text-muted">
                                            No downloadable resources have been
                                            added to this lesson.
                                          </p>
                                        </div>
                                      )}
                                    </div>

                                    {/* LESSON DATES */}

                                    {(lesson.createdAt || lesson.updatedAt) && (
                                      <div className="pt-2 border-t border-border flex flex-wrap gap-x-5 gap-y-1">
                                        {lesson.createdAt && (
                                          <p className="text-[9px] text-muted">
                                            Created:{" "}
                                            {formatDate(lesson.createdAt)}
                                          </p>
                                        )}

                                        {lesson.updatedAt && (
                                          <p className="text-[9px] text-muted">
                                            Last updated:{" "}
                                            {formatDate(lesson.updatedAt)}
                                          </p>
                                        )}
                                      </div>
                                    )}

                                    {/* DETAILS ACTION */}

                                    <div className="flex justify-end pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenEditLesson(
                                            module._id,
                                            lesson,
                                          )
                                        }
                                        className="inline-flex items-center gap-1.5 text-xs bg-orange/10 text-orange border border-orange/20 px-3 py-2 rounded-lg hover:bg-orange/20 transition"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                        Edit Lesson
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {/* MODULE LESSON FOOTER */}

                          <div className="pt-2 flex items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => handleOpenAddLesson(module._id)}
                              className="inline-flex items-center gap-1.5 text-xs text-orange hover:text-orange/80 transition"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Lesson
                            </button>

                            <button
                              type="button"
                              onClick={() => loadLessons(module._id, true)}
                              className="inline-flex items-center gap-1.5 text-[10px] text-muted hover:text-text transition"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Refresh
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ======================================================
          ADD MODULE MODAL
      ====================================================== */}

      <Modal
        isOpen={addingModule}
        onClose={() => {
          if (!savingModule) {
            setAddingModule(false);
            setModuleForm(INITIAL_MODULE_FORM);
          }
        }}
        title="Add Module"
        size="sm"
      >
        <div className="space-y-4">
          <Input
            label="Module Title"
            value={moduleForm.title}
            onChange={(event) =>
              setModuleForm((current) => ({
                ...current,
                title: event.target.value,
              }))
            }
            placeholder="e.g. Introduction to React"
            required
            disabled={savingModule}
          />

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text">
              Description
            </label>

            <textarea
              value={moduleForm.description}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              placeholder="What will students learn in this module?"
              maxLength={500}
              rows={3}
              disabled={savingModule}
              className="w-full resize-y rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text placeholder:text-muted outline-none focus:border-orange/60 disabled:opacity-50"
            />

            <p className="text-[10px] text-muted text-right">
              {moduleForm.description.length}/500
            </p>
          </div>

          <Input
            label="Module Order"
            type="number"
            min="0"
            step="1"
            value={moduleForm.order}
            onChange={(event) =>
              setModuleForm((current) => ({
                ...current,
                order: event.target.value,
              }))
            }
            disabled={savingModule}
          />

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text">
              Student Access Stage
            </label>

            <Select
              value={String(moduleForm.accessStage)}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  accessStage: Number(event.target.value),
                }))
              }
              options={accessStageOptions.map((option) => ({
                value: String(option.value),
                label: option.label,
              }))}
              disabled={savingModule}
            />

            <p className="text-[10px] text-muted">
              {course.isFree
                ? "Free course: modules must use Stage 1."
                : !course.installments?.enabled
                  ? "Installments are disabled. Modules must use Stage 1."
                  : `Choose which of the ${course.installments.count} installment stages unlocks this module.`}
            </p>
          </div>

          <label className="flex items-center gap-3 rounded-xl border border-border bg-surfaceHigh/50 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={moduleForm.isPublished}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  isPublished: event.target.checked,
                }))
              }
              disabled={savingModule}
              className="h-4 w-4 accent-orange"
            />

            <span>
              <span className="block text-sm font-medium text-text">
                Publish module
              </span>

              <span className="block text-[10px] text-muted mt-0.5">
                Make this module available to students, subject to course
                publication and access rules.
              </span>
            </span>
          </label>

          <div className="flex gap-3">
            <button
              type="button"
              disabled={savingModule}
              onClick={() => {
                setAddingModule(false);
                setModuleForm(INITIAL_MODULE_FORM);
              }}
              className="flex-1 inline-flex items-center justify-center gap-2 bg-surfaceHigh border border-border text-text text-sm py-2.5 rounded-xl hover:border-orange/40 disabled:opacity-50 transition"
            >
              <X className="w-4 h-4" />
              Cancel
            </button>

            <button
              type="button"
              disabled={savingModule}
              onClick={handleAddModule}
              className="flex-1 inline-flex items-center justify-center gap-2 bg-orange hover:bg-orange/90 text-white text-sm font-semibold py-2.5 rounded-xl disabled:opacity-50 transition"
            >
              {savingModule ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Adding...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Add Module
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* ======================================================
          EDIT MODULE MODAL
      ====================================================== */}

      <Modal
        isOpen={Boolean(editingModule)}
        onClose={handleCloseEditModule}
        title="Edit Module"
        size="sm"
      >
        <div className="space-y-4">
          <Input
            label="Module Title"
            value={moduleForm.title}
            onChange={(event) =>
              setModuleForm((current) => ({
                ...current,
                title: event.target.value,
              }))
            }
            placeholder="e.g. Introduction to React"
            required
            disabled={savingModuleEdit}
          />

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text">
              Description
            </label>

            <textarea
              value={moduleForm.description}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              placeholder="What will students learn in this module?"
              maxLength={500}
              rows={3}
              disabled={savingModuleEdit}
              className="w-full resize-y rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text placeholder:text-muted outline-none focus:border-orange/60 disabled:opacity-50"
            />

            <p className="text-[10px] text-muted text-right">
              {moduleForm.description.length}/500
            </p>
          </div>

          <Input
            label="Module Order"
            type="number"
            min="0"
            step="1"
            value={moduleForm.order}
            onChange={(event) =>
              setModuleForm((current) => ({
                ...current,
                order: event.target.value,
              }))
            }
            disabled={savingModuleEdit}
          />

          {/* INSTALLMENT ACCESS STAGE */}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text">
              Student Access Stage
            </label>

            <Select
              value={String(moduleForm.accessStage)}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  accessStage: Number(event.target.value),
                }))
              }
              options={accessStageOptions.map((option) => ({
                value: String(option.value),
                label: option.label,
              }))}
              disabled={savingModuleEdit}
            />

            <p className="text-[10px] text-muted">
              {course.isFree
                ? "This is a free course. All modules must use Stage 1."
                : !course.installments?.enabled
                  ? "Installments are disabled. All modules must use Stage 1."
                  : `This course has ${course.installments.count} installment stages. Students gain access according to their payment stage.`}
            </p>
          </div>

          <label className="flex items-center gap-3 rounded-xl border border-border bg-surfaceHigh/50 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={moduleForm.isPublished}
              onChange={(event) =>
                setModuleForm((current) => ({
                  ...current,
                  isPublished: event.target.checked,
                }))
              }
              disabled={savingModuleEdit}
              className="h-4 w-4 accent-orange"
            />

            <span>
              <span className="block text-sm font-medium text-text">
                Publish module
              </span>

              <span className="block text-[10px] text-muted mt-0.5">
                Make this module available to students, subject to course
                publication and access rules.
              </span>
            </span>
          </label>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleCloseEditModule}
              disabled={savingModuleEdit}
              className="flex-1 inline-flex items-center justify-center gap-2 bg-surfaceHigh border border-border text-text text-sm py-2.5 rounded-xl hover:border-orange/40 disabled:opacity-50 transition"
            >
              <X className="w-4 h-4" />
              Cancel
            </button>

            <button
              type="button"
              onClick={handleUpdateModule}
              disabled={savingModuleEdit}
              className="flex-1 inline-flex items-center justify-center gap-2 bg-orange hover:bg-orange/90 text-white text-sm font-semibold py-2.5 rounded-xl disabled:opacity-50 transition"
            >
              {savingModuleEdit ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Edit3 className="w-4 h-4" />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* ======================================================
          ADD / EDIT LESSON MODAL
      ====================================================== */}

      <Modal
        isOpen={Boolean(addingLesson || editingLesson)}
        onClose={handleCloseLessonModal}
        title={editingLesson ? "Edit Lesson" : "Add Lesson"}
        size="sm"
      >
        <div className="max-h-[75vh] overflow-y-auto pr-1">
          <div className="space-y-3">
            {/* LESSON TITLE */}

            <Input
              label="Lesson Title"
              value={lessonForm.title}
              onChange={(event) =>
                setLessonForm((current) => ({
                  ...current,
                  title: event.target.value,
                }))
              }
              placeholder="e.g. What is React?"
              required
              disabled={savingLesson}
            />

            {/* LESSON TYPE AND DURATION */}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Lesson Type"
                value={lessonForm.type}
                onChange={(event) =>
                  setLessonForm((current) => ({
                    ...current,
                    type: event.target.value,
                  }))
                }
                options={LESSON_TYPES}
                disabled={savingLesson}
              />

              <Input
                label="Duration (minutes)"
                type="number"
                min="0"
                step="1"
                value={lessonForm.duration}
                onChange={(event) =>
                  setLessonForm((current) => ({
                    ...current,
                    duration:
                      event.target.value === ""
                        ? ""
                        : Number(event.target.value),
                  }))
                }
                disabled={savingLesson}
              />
            </div>

            {/* DESCRIPTION */}

            <div>
              <label className="block text-xs font-medium text-text mb-1.5">
                Description
              </label>

              <textarea
                value={lessonForm.description}
                onChange={(event) =>
                  setLessonForm((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="Brief description of this lesson..."
                maxLength={500}
                rows={2}
                disabled={savingLesson}
                className="w-full bg-surfaceHigh border border-border rounded-xl px-3 py-2 text-xs text-text placeholder:text-muted outline-none focus:border-orange/50 transition resize-none"
              />
            </div>

            {/* CONTENT */}

            {(lessonForm.type === "text" ||
              lessonForm.type === "assignment") && (
              <div>
                <label className="block text-xs font-medium text-text mb-1.5">
                  Lesson Content
                </label>

                <textarea
                  value={lessonForm.content}
                  onChange={(event) =>
                    setLessonForm((current) => ({
                      ...current,
                      content: event.target.value,
                    }))
                  }
                  placeholder="Enter lesson content..."
                  rows={5}
                  disabled={savingLesson}
                  className="w-full bg-surfaceHigh border border-border rounded-xl px-3 py-2 text-xs text-text placeholder:text-muted outline-none focus:border-orange/50 transition resize-y"
                />
              </div>
            )}

            {/* INSTRUCTOR NOTES */}

            <div>
              <label className="block text-xs font-medium text-text mb-1.5">
                Instructor Notes
              </label>

              <textarea
                value={lessonForm.notes}
                onChange={(event) =>
                  setLessonForm((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                placeholder="Private notes for this lesson..."
                rows={2}
                disabled={savingLesson}
                className="w-full bg-surfaceHigh border border-border rounded-xl px-3 py-2 text-xs text-text placeholder:text-muted outline-none focus:border-orange/50 transition resize-none"
              />
            </div>

            {/* FREE PREVIEW */}

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={lessonForm.isFreePreview}
                onChange={(event) =>
                  setLessonForm((current) => ({
                    ...current,
                    isFreePreview: event.target.checked,
                  }))
                }
                disabled={savingLesson}
                className="w-4 h-4 accent-orange"
              />

              <div>
                <span className="block text-xs font-medium text-text">
                  Free Preview
                </span>

                <span className="block text-[10px] text-muted">
                  Students can access this lesson before enrollment, subject to
                  course preview rules.
                </span>
              </div>
            </label>

            {/* ==================================================
                VIDEO UPLOAD
            ================================================== */}

            {lessonForm.type === "video" && (
              <div className="border border-border rounded-xl p-3 bg-surfaceHigh">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div>
                    <p className="text-xs font-semibold text-text">
                      Lesson Video
                    </p>

                    <p className="text-[10px] text-muted">
                      Upload or replace the lesson video.
                    </p>
                  </div>

                  {currentEditingLesson?.video?.public_id && (
                    <span className="text-[10px] text-green-400">Uploaded</span>
                  )}
                </div>

                {getVideoExists(currentEditingLesson) && (
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-surface p-2.5 mb-2">
                    <Video className="w-4 h-4 text-green-400 shrink-0" />

                    <div className="min-w-0">
                      <p className="text-xs font-medium text-text">
                        Video is stored
                      </p>

                      <p className="text-[10px] text-muted">
                        Secure authenticated video. Playback preview is handled
                        separately.
                      </p>
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2.5 border border-dashed border-border hover:border-orange/40 rounded-lg px-3 py-2.5 cursor-pointer transition">
                  <Upload className="w-4 h-4 text-muted shrink-0" />

                  <div className="min-w-0">
                    <p className="text-xs font-medium text-text truncate">
                      {selectedVideo ? selectedVideo.name : "Choose video file"}
                    </p>

                    <p className="text-[9px] text-muted">
                      MP4, MOV, AVI or MKV
                    </p>
                  </div>

                  <input
                    type="file"
                    accept=".mp4,.mov,.avi,.mkv,video/mp4,video/quicktime,video/x-msvideo"
                    className="hidden"
                    onChange={handleVideoSelect}
                    disabled={savingLesson || Boolean(uploadingVideo)}
                  />
                </label>

                {selectedVideo && (
                  <p className="text-[10px] text-muted mt-2">
                    Selected file: {selectedVideo.name}
                  </p>
                )}

                {selectedVideo && editingLesson && (
                  <button
                    type="button"
                    disabled={uploadingVideo === currentEditingLesson?._id}
                    onClick={handleUploadVideo}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 bg-orange hover:bg-orange/90 text-white text-xs font-semibold py-2 rounded-lg disabled:opacity-50 transition"
                  >
                    {uploadingVideo === currentEditingLesson?._id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        Upload Video
                      </>
                    )}
                  </button>
                )}

                {!editingLesson && (
                  <p className="text-[10px] text-muted mt-2">
                    Save the lesson first. You can then upload its video from
                    the Edit Lesson window.
                  </p>
                )}
              </div>
            )}

            {/* ==================================================
                LESSON RESOURCES
            ================================================== */}

            {editingLesson && (
              <div className="border border-border rounded-xl p-3 bg-surfaceHigh">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <p className="text-xs font-semibold text-text">
                      Lesson Resources
                    </p>

                    <p className="text-[10px] text-muted">
                      Upload downloadable materials for this lesson.
                    </p>
                  </div>

                  <Paperclip className="w-4 h-4 text-muted" />
                </div>

                {currentEditingResources.length > 0 ? (
                  <div className="space-y-1.5 mb-3">
                    {currentEditingResources.map((resource) => (
                      <div
                        key={resource._id}
                        className="flex items-center gap-2 rounded-lg border border-border bg-surface p-2"
                      >
                        <File className="w-4 h-4 text-orange shrink-0" />

                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-text truncate">
                            {resource.name}
                          </p>

                          <p className="text-[10px] text-muted capitalize">
                            {resource.type || "Resource"}
                            {resource.file?.size
                              ? ` · ${formatFileSize(resource.file.size)}`
                              : ""}
                          </p>

                          {resource.description && (
                            <p className="text-[10px] text-muted mt-0.5">
                              {resource.description}
                            </p>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={deletingResource === resource._id}
                          onClick={() => handleDeleteResource(resource._id)}
                          title="Delete resource"
                          className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-red hover:bg-red/10 disabled:opacity-50 transition"
                        >
                          {deletingResource === resource._id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[10px] text-muted mb-3">
                    No resources have been added to this lesson.
                  </p>
                )}

                <label className="flex items-center gap-2.5 border border-dashed border-border hover:border-orange/40 rounded-lg px-3 py-2.5 cursor-pointer transition">
                  <Upload className="w-4 h-4 text-muted shrink-0" />

                  <div className="min-w-0">
                    <p className="text-xs font-medium text-text truncate">
                      {selectedResource
                        ? selectedResource.name
                        : "Choose resource file"}
                    </p>

                    <p className="text-[9px] text-muted">
                      PDF, DOC, DOCX, PPT, PPTX or archive
                    </p>
                  </div>

                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.ppt,.pptx,.zip,.tar,.gz"
                    className="hidden"
                    onChange={handleResourceSelect}
                    disabled={uploadingResource}
                  />
                </label>

                {selectedResource && (
                  <div className="space-y-2 mt-3">
                    <Input
                      label="Resource Name"
                      value={resourceName}
                      onChange={(event) => setResourceName(event.target.value)}
                      maxLength={100}
                      disabled={uploadingResource}
                    />

                    <div>
                      <label className="block text-xs font-medium text-text mb-1.5">
                        Description
                      </label>

                      <textarea
                        value={resourceDescription}
                        onChange={(event) =>
                          setResourceDescription(event.target.value)
                        }
                        maxLength={300}
                        rows={2}
                        placeholder="Briefly describe this resource..."
                        disabled={uploadingResource}
                        className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-text placeholder:text-muted outline-none focus:border-orange/50 transition resize-none"
                      />
                    </div>

                    <Select
                      label="Resource Type (optional)"
                      value={resourceType}
                      onChange={(event) => setResourceType(event.target.value)}
                      options={[
                        {
                          value: "",
                          label: "Detect automatically",
                        },
                        ...RESOURCE_TYPES,
                      ]}
                      disabled={uploadingResource}
                    />

                    <button
                      type="button"
                      onClick={handleUploadResource}
                      disabled={uploadingResource}
                      className="w-full inline-flex items-center justify-center gap-2 bg-orange hover:bg-orange/90 text-white text-xs font-semibold py-2 rounded-lg disabled:opacity-50 transition"
                    >
                      {uploadingResource ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Uploading Resource...
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5" />
                          Upload Resource
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {!editingLesson && (
              <div className="rounded-xl border border-dashed border-border p-3">
                <p className="text-[10px] text-muted">
                  Save this lesson first to attach videos and downloadable
                  resources.
                </p>
              </div>
            )}

            {/* ==================================================
                LESSON ACTIONS
            ================================================== */}

            <div className="flex gap-2 pt-1 sticky bottom-0 bg-surface pb-1">
              <button
                type="button"
                disabled={
                  savingLesson || Boolean(uploadingVideo) || uploadingResource
                }
                onClick={handleCloseLessonModal}
                className="flex-1 inline-flex items-center justify-center gap-1.5 bg-surfaceHigh border border-border text-text text-xs py-2.5 rounded-xl hover:border-orange/40 disabled:opacity-50 transition"
              >
                <X className="w-3.5 h-3.5" />
                Close
              </button>

              <button
                type="button"
                disabled={savingLesson}
                onClick={editingLesson ? handleUpdateLesson : handleAddLesson}
                className="flex-1 inline-flex items-center justify-center gap-1.5 bg-orange hover:bg-orange/90 text-white text-xs font-semibold py-2.5 rounded-xl disabled:opacity-50 transition"
              >
                {savingLesson ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {editingLesson ? "Saving..." : "Adding..."}
                  </>
                ) : editingLesson ? (
                  <>
                    <Edit3 className="w-3.5 h-3.5" />
                    Save Changes
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    Add Lesson
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
