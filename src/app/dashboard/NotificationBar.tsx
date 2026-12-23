"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface Alert {
  id: string;
  type: string;
  title: string;
  message: string;
  date: string;
  link?: string | null;
  isPersisted?: boolean;
}

export default function NotificationBar() {
  const router = useRouter();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [unreadWorkflowCount, setUnreadWorkflowCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);

  const fetchAlerts = async () => {
    try {
      const res = await fetch("/api/notifications");
      const data = await res.json();
      if (res.ok) {
        setAlerts(data.alerts || []);
        setUnreadWorkflowCount(data.unreadWorkflowCount || 0);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchAlerts();
    // Poll every 30 seconds for dynamic workspace updates
    const interval = setInterval(fetchAlerts, 30000);
    return () => clearInterval(interval);
  }, []);

  const markAsRead = async (id: string) => {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => a.id !== id));
        setUnreadWorkflowCount((prev) => Math.max(0, prev - 1));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const markAllRead = async () => {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => !a.isPersisted));
        setUnreadWorkflowCount(0);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAlertClick = async (alert: Alert) => {
    if (alert.isPersisted) {
      await markAsRead(alert.id);
    }
    if (alert.link) {
      setIsOpen(false);
      router.push(alert.link);
    }
  };

  return (
    <div style={{ position: "relative" }}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        style={{
          background: "none",
          border: "none",
          fontSize: "20px",
          cursor: "pointer",
          position: "relative",
          display: "flex",
          alignItems: "center",
          color: "white",
        }}
        title="View workspace alerts"
      >
        🔔
        {alerts.length > 0 && (
          <span
            style={{
              position: "absolute",
              top: "-5px",
              right: "-5px",
              backgroundColor: "var(--error)",
              color: "white",
              borderRadius: "50%",
              minWidth: "16px",
              height: "16px",
              padding: "0 4px",
              fontSize: "10px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 800,
            }}
          >
            {alerts.length}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className="glass-panel"
          style={{
            position: "absolute",
            right: 0,
            top: "35px",
            width: "360px",
            maxHeight: "440px",
            overflowY: "auto",
            zIndex: 1000,
            padding: "16px",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
            boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.5)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border)", paddingBottom: "8px", gap: "8px" }}>
            <span style={{ fontSize: "13px", fontWeight: 700 }}>Workspace Alerts</span>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              {unreadWorkflowCount > 0 && (
                <button
                  onClick={markAllRead}
                  style={{ background: "none", border: "none", color: "var(--accent)", cursor: "pointer", fontSize: "11px", fontWeight: 600 }}
                >
                  Mark all read
                </button>
              )}
              <button onClick={() => setIsOpen(false)} style={{ background: "none", border: "none", color: "var(--text-secondary)", cursor: "pointer", fontSize: "14px" }}>&times;</button>
            </div>
          </div>

          {alerts.length === 0 ? (
            <span style={{ fontSize: "12px", color: "var(--text-secondary)", textAlign: "center", padding: "10px 0" }}>
              No critical alerts or warnings logged.
            </span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {alerts.map((alert) => (
                <div
                  key={alert.id}
                  onClick={() => handleAlertClick(alert)}
                  style={{
                    padding: "10px",
                    borderRadius: "var(--radius-sm)",
                    backgroundColor: alert.isPersisted ? "rgba(59, 130, 246, 0.06)" : "rgba(255, 255, 255, 0.02)",
                    borderLeft: `3px solid ${
                      alert.type === "WORKFLOW_NOTIFICATION"
                        ? "#3b82f6"
                        : alert.type === "URGENT_TASK"
                        ? "var(--warning)"
                        : alert.type === "INVENTORY_ALERT"
                        ? "var(--error)"
                        : "var(--accent)"
                    }`,
                    fontSize: "12px",
                    cursor: alert.link ? "pointer" : "default",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                    <span style={{ display: "block", fontWeight: 700, color: "white" }}>{alert.title}</span>
                    {alert.isPersisted && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          markAsRead(alert.id);
                        }}
                        style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: "10px", flexShrink: 0 }}
                        title="Mark as read"
                      >
                        ✓
                      </button>
                    )}
                  </div>
                  <p style={{ color: "var(--text-secondary)", marginTop: "2px", lineHeight: "1.4" }}>{alert.message}</p>
                  <span style={{ display: "block", fontSize: "10px", color: "var(--text-muted)", marginTop: "4px" }}>
                    {new Date(alert.date).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
