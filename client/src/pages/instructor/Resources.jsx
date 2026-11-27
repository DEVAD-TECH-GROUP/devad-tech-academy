import { useEffect, useState } from "react";
import { Download, FileText, RefreshCw } from "lucide-react";
import { toast } from "react-hot-toast";

import api from "../../api/Api";

import EmptyState from "../../components/common/EmptyState";
import { SkeletonCard } from "../../components/common/Skeleton";

export default function Resources() {
  const [resources, setResources] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadResources = async () => {
    try {
      setLoading(true);

      const response = await api.get("/instructor/resource-library");

      const data = response.data?.data;

      setResources(
        Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [],
      );
    } catch (error) {
      console.error("Failed to load resource library:", error);

      toast.error(error.response?.data?.message || "Failed to load resources");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadResources();
  }, []);

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(3)].map((_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5 fi">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="dsp text-xl font-bold text-text">Resource Library</h1>

          <p className="text-xs text-muted mt-1">
            Manage and access your learning resources.
          </p>
        </div>

        <button
          type="button"
          onClick={loadResources}
          className="w-9 h-9 rounded-xl border border-border bg-surface flex items-center justify-center text-muted hover:text-orange transition-colors"
          title="Refresh resources"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {resources.length === 0 ? (
        <EmptyState
          icon="🗂️"
          title="No resources"
          message="Your resource library is currently empty."
        />
      ) : (
        <div className="space-y-3">
          {resources.map((resource) => (
            <div
              key={resource._id}
              className="bg-surface border border-border rounded-2xl p-4 flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-orange/10 flex items-center justify-center text-orange shrink-0">
                <FileText size={19} />
              </div>

              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-text truncate">
                  {resource.title || resource.name || "Untitled resource"}
                </p>

                <p className="text-[10px] text-muted mt-1">
                  {resource.type || resource.file?.format || "File"}
                </p>
              </div>

              {resource.file?.url && (
                <a
                  href={resource.file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-orange hover:underline shrink-0 flex items-center gap-1"
                >
                  <Download size={14} />
                  Download
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
