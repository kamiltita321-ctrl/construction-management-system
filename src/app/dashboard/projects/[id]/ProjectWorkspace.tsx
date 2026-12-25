"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import MilestonesList from "./MilestonesList";
import ProjectDocuments from "./ProjectDocuments";
import ReportsDashboard from "../../reports/ReportsDashboard";
import SummaryDashboard from "../../reports/SummaryDashboard";
import ScheduleUploader from "./ScheduleUploader";
import EditProjectPanel from "./EditProjectPanel";
import {
  buildPrintHeaderHtml,
  buildPrintFooterHtml,
  getExportPrintStyles,
  type ExportMetadata,
} from "@/lib/export-formatters";

interface User {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
}

interface Project {
  id: string;
  name: string;
  code: string;
  description: string | null;
  location: string;
  startDate: string;
  endDate: string | null;
  status: string;
  budget: number;
  revisedBudget: number | null;
  category: string;
  lagReason: string | null;
  manager: User;
  engineers: User[];
  materials: Array<{
    id: string;
    allocatedQty: number;
    consumedQty: number;
    material: { id: string; name: string; unit: string; stockCount: number; minStock: number };
  }>;
  documents: Array<{
    id: string;
    title: string;
    fileUrl: string;
    fileType: string;
    fileSize: number;
    uploadedBy: string;
    createdAt: string;
  }>;
  milestones: Array<{
    id: string;
    title: string;
    description: string | null;
    dueDate: string;
    isCompleted: boolean;
  }>;
}

interface Task {
  id: string;
  title: string;
  description: string | null;
  dueDate: string;
  status: string;
  type: string;
  progress: number;
  workflowStage: string;
  projectId: string;
  creatorId?: string;
  assigneeId: string | null;
  assignee: { firstName: string; lastName: string } | null;
  creator?: { firstName: string; lastName: string; role: string } | null;
  history?: Array<{ id: string; fromStage: string; toStage: string; action: string; actorName: string; actorRole: string; note: string | null; createdAt: string }>;
  comments?: Array<{ id: string; authorName: string; authorRole: string; content: string; createdAt: string }>;
  lastReturnReason?: string | null;
}

interface ChangeOrder {
  id: string;
  title: string;
  description: string;
  estimatedCost: number;
  status: string;
  workflowStage: string;
  rejectionReason: string | null;
  lastReturnReason?: string | null;
  requestLetterUrl: string | null;
  projectId: string;
  requesterId?: string;
  requester: { firstName: string; lastName: string; role?: string };
  approver: { firstName: string; lastName: string } | null;
  history?: Array<{ id: string; fromStage: string; toStage: string; action: string; actorName: string; actorRole: string; note: string | null; createdAt: string }>;
  comments?: Array<{ id: string; authorName: string; authorRole: string; content: string; createdAt: string }>;
}

interface ProjectNote {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  author: { firstName: string; lastName: string; role: string };
}

interface ProjectWorkspaceProps {
  project: Project;
  currentUser: User;
  initialTasks: any[];
  initialChangeOrders: any[];
  teamMembers?: any[];
  initialReports: any[];
  initialSummaries: any[];
  latestLagReason?: { text: string; reportDate: string } | null;
  initialSchedule?: {
    fileName: string;
    parsedWbs: any;
    parsedResources: any;
    parsedBudget: any;
    uploadedBy: string;
    updatedAt: string;
  } | null;
}

export default function ProjectWorkspace({
  project,
  currentUser,
  initialTasks,
  initialChangeOrders,
  teamMembers = [],
  initialReports,
  initialSummaries,
  latestLagReason,
  initialSchedule = null,
}: ProjectWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "crew" | "daily-logs" | "inventory" | "reports" | "documents" | "schedule"
  >("dashboard");

  // Sub-tab within Daily Logs
  const [dailySubTab, setDailySubTab] = useState<
    "qc-log" | "work-orders" | "change-orders" | "notes" | "visitors" | "inspection"
  >("qc-log");

  // Scoped Workspace State
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const [changeOrders, setChangeOrders] = useState<ChangeOrder[]>(initialChangeOrders);
  const [notes, setNotes] = useState<ProjectNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);

  // Form Modals / Input State
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isCOModalOpen, setIsCOModalOpen] = useState(false);
  const [coRejectionModalOpen, setCoRejectionModalOpen] = useState(false);
  const [activeCoId, setActiveCoId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Task form fields
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  // Change Order form fields
  const [coTitle, setCoTitle] = useState("");
  const [coDesc, setCoDesc] = useState("");
  const [coCost, setCoCost] = useState("");
  const [coLetterFile, setCoLetterFile] = useState<File | null>(null);
  const [coUploadingId, setCoUploadingId] = useState<string | null>(null);
  const [expandedCoComments, setExpandedCoComments] = useState<Record<string, boolean>>({});
  const [expandedCoHistory, setExpandedCoHistory] = useState<Record<string, boolean>>({});
  const [newCoComments, setNewCoComments] = useState<Record<string, string>>({});
  const [taskFormError, setTaskFormError] = useState("");
  const [coFormError, setCoFormError] = useState("");

  // Team management state (for exec roles)
  const [allUsers, setAllUsers] = useState<Array<{ id: string; firstName: string; lastName: string; email: string; role: string; isAssigned: boolean }>>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamSearch, setTeamSearch] = useState("");
  const [localEngineers, setLocalEngineers] = useState<Array<{ id: string; firstName: string; lastName: string; email: string; role: string }>>(project.engineers);

  // Task comments/audit trail state
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});
  const [newComments, setNewComments] = useState<Record<string, string>>({});

  // Note form fields
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");

  // Overview inline Lag Reason state
  const [lagReasonInput, setLagReasonInput] = useState(project.lagReason || "");
  const [lagSaving, setLagSaving] = useState(false);
  const [lagMessage, setLagMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [isLoading, setIsLoading] = useState(false);

  const handleSaveLagReason = async () => {
    setLagSaving(true);
    setLagMessage(null);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lagReason: lagReasonInput.trim() || null }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setLagMessage({ type: "err", text: d.error || "Failed to update lag reason." });
      } else {
        setLagMessage({ type: "ok", text: "Lag reason saved." });
        router.refresh();
      }
    } catch {
      setLagMessage({ type: "err", text: "Network error while saving lag reason." });
    } finally {
      setLagSaving(false);
    }
  };

  // Load Notes when Notes sub-tab is active inside Daily Logs
  useEffect(() => {
    if (activeTab === "daily-logs" && dailySubTab === "notes") {
      setNotesLoading(true);
      fetch(`/api/projects/${project.id}/notes`)
        .then((res) => res.json())
        .then((data) => {
          if (data.notes) setNotes(data.notes);
        })
        .catch((err) => console.error("Error fetching notes:", err))
        .finally(() => setNotesLoading(false));
    }
  }, [activeTab, dailySubTab, project.id]);

  // Auto-load fresh user list whenever Head Office opens the Team tab
  const loadTeamUsers = async () => {
    setTeamLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/team`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setAllUsers(d.users || []);
      }
    } catch (err) {
      console.error("Error fetching team users:", err);
    } finally {
      setTeamLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "crew" && currentUser.role !== "PROJECT_MANAGER" && (
      currentUser.role === "GENERAL_MANAGER" ||
      currentUser.role === "DEPUTY_GENERAL_MANAGER" ||
      currentUser.role === "VP_OF_CONSTRUCTION"
    )) {
      loadTeamUsers();
    }
  }, [activeTab, project.id, currentUser.role]);

  const isOE = currentUser.role === "OFFICE_ENGINEER";
  const isCE = currentUser.role === "CONSTRUCTION_ENGINEER";
  const isSE = currentUser.role === "SITE_ENGINEER";
  const isPM = currentUser.role === "PROJECT_MANAGER";
  const isHeadOffice =
    currentUser.role === "GENERAL_MANAGER" ||
    currentUser.role === "DEPUTY_GENERAL_MANAGER" ||
    currentUser.role === "VP_OF_CONSTRUCTION";
  const isTopRole = isHeadOffice || isPM; // Can see Schedule, edit project

  // Work Orders: CE initiates, SE executes, CE final QC, PM approves, Consultant reviews
  const canModifyTasks = isHeadOffice || isPM || isCE;

  // Change orders: PM approves at PM_APPROVAL; Consultant (Head Office) accepts/rejects at CONSULTANT_REVIEW
  const canApproveCO = isHeadOffice || isPM;

  // Change orders initiated strictly by Construction Engineer
  const canRequestCO = isCE;

  // Live 25% Budget Hard Gate computation (non-rejected COs)
  const coBudgetThreshold = Number((project.budget * 0.25).toFixed(2));
  const coExistingCommitted = Number(
    changeOrders
      .filter((c) => c.status !== "REJECTED")
      .reduce((sum, c) => sum + (Number(c.estimatedCost) || 0), 0)
      .toFixed(2)
  );
  const coRemainingHeadroom = Number(Math.max(0, coBudgetThreshold - coExistingCommitted).toFixed(2));
  const coDraftAmount = Number(coCost) || 0;
  const coProjectedTotal = Number((coExistingCommitted + (coDraftAmount > 0 ? coDraftAmount : 0)).toFixed(2));
  const coProjectedPct = project.budget > 0 ? Number(((coProjectedTotal / project.budget) * 100).toFixed(2)) : 0;
  const coDraftExceedsGate = project.budget > 0 && coDraftAmount > 0 && coProjectedTotal > coBudgetThreshold;

  // Visitors & Inspections states
  interface Visitor {
    id: string;
    visitorName: string;
    organization: string | null;
    purpose: string;
    visitDatetime: string;
    badgeNumber: string | null;
    remarks: string | null;
    escortedBy: { firstName: string; lastName: string } | null;
    loggedBy: { firstName: string; lastName: string };
  }

  interface Inspection {
    id: string;
    inspectionType: string;
    inspectorName: string;
    inspectionDate: string;
    area: string;
    outcome: string;
    workflowStage: string;
    followUpDate: string | null;
    findings: string | null;
    conductedBy: { firstName: string; lastName: string; role?: string };
  }

  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [visitorsLoading, setVisitorsLoading] = useState(false);
  const [visitorName, setVisitorName] = useState("");
  const [visitorOrg, setVisitorOrg] = useState("");
  const [visitorPurpose, setVisitorPurpose] = useState("Inspection");
  const [visitorDatetime, setVisitorDatetime] = useState("");
  const [visitorBadge, setVisitorBadge] = useState("");
  const [visitorEscortId, setVisitorEscortId] = useState("");
  const [visitorRemarks, setVisitorRemarks] = useState("");

  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [inspectionsLoading, setInspectionsLoading] = useState(false);
  const [inspectionType, setInspectionType] = useState("STRUCTURAL_SAFETY");
  const [inspectorNameField, setInspectorNameField] = useState("");
  const [inspectionDate, setInspectionDate] = useState("");
  const [inspectionArea, setInspectionArea] = useState("");
  const [inspectionFollowUp, setInspectionFollowUp] = useState("");
  const [inspectionFindings, setInspectionFindings] = useState("");
  const [encodeOutcomes, setEncodeOutcomes] = useState<Record<string, string>>({});
  const [encodeFindings, setEncodeFindings] = useState<Record<string, string>>({});

  // Withdrawal Vouchers state
  const [vouchers, setVouchers] = useState<Array<{
    id: string;
    quantity: number;
    purpose: string | null;
    status: string;
    ceNotes: string | null;
    pmNotes: string | null;
    createdAt: string;
    material: { id: string; name: string; unit: string };
    requestedBy: { firstName: string; lastName: string; role: string };
    approver: { firstName: string; lastName: string } | null;
  }>>([]);
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [voucherMaterialId, setVoucherMaterialId] = useState("");
  const [voucherQty, setVoucherQty] = useState("");
  const [voucherPurpose, setVoucherPurpose] = useState("");

  // Small-Item Procurement state
  const [procurements, setProcurements] = useState<Array<{
    id: string;
    itemName: string;
    quantity: number;
    unit: string;
    estimatedCost: number | null;
    justification: string | null;
    status: string;
    ceNotes: string | null;
    pmNotes: string | null;
    orderRef: string | null;
    createdAt: string;
    requestedBy: { firstName: string; lastName: string; role: string };
    approver: { firstName: string; lastName: string } | null;
  }>>([]);
  const [procurementsLoading, setProcurementsLoading] = useState(false);
  const [procItemName, setProcItemName] = useState("");
  const [procQty, setProcQty] = useState("");
  const [procUnit, setProcUnit] = useState("pcs");
  const [procCost, setProcCost] = useState("");
  const [procJustification, setProcJustification] = useState("");

  useEffect(() => {
    if (activeTab === "inventory") {
      setVouchersLoading(true);
      fetch(`/api/projects/${project.id}/withdrawal-vouchers`)
        .then((res) => res.json())
        .then((data) => {
          if (data.vouchers) setVouchers(data.vouchers);
        })
        .catch((err) => console.error("Error fetching vouchers:", err))
        .finally(() => setVouchersLoading(false));

      setProcurementsLoading(true);
      fetch(`/api/projects/${project.id}/procurement`)
        .then((res) => res.json())
        .then((data) => {
          if (data.requests) setProcurements(data.requests);
        })
        .catch((err) => console.error("Error fetching procurement:", err))
        .finally(() => setProcurementsLoading(false));
    }
  }, [activeTab, project.id]);

  const handleCreateProcurement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!procItemName.trim() || !procQty || !procUnit.trim()) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/procurement`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemName: procItemName.trim(),
          quantity: Number(procQty),
          unit: procUnit.trim(),
          estimatedCost: procCost ? Number(procCost) : null,
          justification: procJustification.trim() || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.request) {
        setProcurements((prev) => [data.request, ...prev]);
        setProcItemName("");
        setProcQty("");
        setProcCost("");
        setProcJustification("");
        router.refresh();
      } else {
        alert(data.error || "Failed to submit procurement request.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleProcurementAction = async (
    requestId: string,
    action: "CE_VET" | "CE_REJECT" | "PM_APPROVE" | "PM_REJECT" | "MARK_ORDERED" | "MARK_DELIVERED"
  ) => {
    let notes = "";
    let orderRef = "";
    if (action.includes("REJECT")) {
      const val = prompt("Please enter a rejection reason (required):");
      if (val === null) return;
      if (!val.trim()) {
        alert("A rejection reason is required.");
        return;
      }
      notes = val.trim();
    } else if (action === "MARK_ORDERED") {
      const val = prompt("Enter purchase order reference (optional):");
      if (val === null) return;
      orderRef = val.trim();
    }
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/procurement`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action, notes, orderRef }),
      });
      const data = await res.json();
      if (res.ok && data.request) {
        setProcurements((prev) => prev.map((p) => (p.id === requestId ? data.request : p)));
        router.refresh();
      } else {
        alert(data.error || "Procurement action failed.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voucherMaterialId || !voucherQty) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/withdrawal-vouchers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          materialId: voucherMaterialId,
          quantity: Number(voucherQty),
          purpose: voucherPurpose || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.voucher) {
        setVouchers((prev) => [data.voucher, ...prev]);
        setVoucherMaterialId("");
        setVoucherQty("");
        setVoucherPurpose("");
        router.refresh();
      } else {
        alert(data.error || "Failed to submit withdrawal voucher.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleVoucherAction = async (
    voucherId: string,
    action: "CE_APPROVE" | "CE_REJECT" | "PM_APPROVE" | "PM_REJECT"
  ) => {
    let notes = "";
    if (action.includes("REJECT")) {
      const val = prompt("Please enter a rejection reason (required):");
      if (val === null) return;
      if (!val.trim()) {
        alert("A rejection reason is required.");
        return;
      }
      notes = val.trim();
    }
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/withdrawal-vouchers`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voucherId, action, notes }),
      });
      const data = await res.json();
      if (res.ok && data.voucher) {
        setVouchers((prev) => prev.map((v) => (v.id === voucherId ? data.voucher : v)));
        router.refresh();
      } else {
        alert(data.error || "Voucher action failed.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Load Visitors & Inspections
  useEffect(() => {
    if (activeTab === "daily-logs") {
      if (dailySubTab === "visitors") {
        setVisitorsLoading(true);
        fetch(`/api/projects/${project.id}/visitors`)
          .then((res) => res.json())
          .then((data) => {
            if (data.visitors) setVisitors(data.visitors);
          })
          .catch((err) => console.error("Error fetching visitors:", err))
          .finally(() => setVisitorsLoading(false));
      } else if (dailySubTab === "inspection") {
        setInspectionsLoading(true);
        fetch(`/api/projects/${project.id}/inspections`)
          .then((res) => res.json())
          .then((data) => {
            if (data.inspections) setInspections(data.inspections);
          })
          .catch((err) => console.error("Error fetching inspections:", err))
          .finally(() => setInspectionsLoading(false));
      }
    }
  }, [activeTab, dailySubTab, project.id]);

  const handleCreateVisitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitorName || !visitorPurpose || !visitorDatetime) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/visitors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorName,
          organization: visitorOrg || null,
          purpose: visitorPurpose,
          visitDatetime: visitorDatetime,
          badgeNumber: visitorBadge || null,
          remarks: visitorRemarks || null,
          escortedById: visitorEscortId || null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setVisitors([data.visitor, ...visitors]);
        setVisitorName("");
        setVisitorOrg("");
        setVisitorPurpose("Inspection");
        setVisitorDatetime("");
        setVisitorBadge("");
        setVisitorEscortId("");
        setVisitorRemarks("");
      } else {
        alert(data.error || "Failed to log visitor");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectionType || !inspectorNameField || !inspectionDate || !inspectionArea) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/inspections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inspectionType,
          inspectorName: inspectorNameField,
          inspectionDate,
          area: inspectionArea,
          followUpDate: inspectionFollowUp || null,
          findings: inspectionFindings || null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setInspections([data.inspection, ...inspections]);
        setInspectorNameField("");
        setInspectionDate("");
        setInspectionArea("");
        setInspectionFollowUp("");
        setInspectionFindings("");
        router.refresh();
      } else {
        alert(data.error || "Failed to create inspection request.");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInspectionAction = async (
    inspectionId: string,
    action: "PM_APPROVE" | "START_INSPECTION" | "ENCODE_RESULT",
    extra?: { outcome?: string; findings?: string }
  ) => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/inspections`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inspectionId, action, ...extra }),
      });
      const data = await res.json();
      if (res.ok && data.inspection) {
        setInspections((prev) =>
          prev.map((ins) => (ins.id === inspectionId ? data.inspection : ins))
        );
        router.refresh();
      } else {
        alert(data.error || "Inspection action failed.");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Task handlers
  const handleTaskStatusChange = async (taskId: string, newStatus: string, currentProgress: number) => {
    let finalProgress = currentProgress;
    if (newStatus === "COMPLETED") {
      finalProgress = 100;
    } else if (newStatus === "APPROVED" && currentProgress === 100) {
      finalProgress = 0;
    }

    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, progress: finalProgress }),
      });

      if (res.ok) {
        const data = await res.json();
        setTasks(tasks.map((t) => (t.id === taskId ? { ...t, status: data.task.status, progress: data.task.progress } : t)));
        router.refresh();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleTaskProgressChange = async (taskId: string, newProgress: number) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progress: newProgress }),
      });

      if (res.ok) {
        const data = await res.json();
        setTasks(tasks.map((t) => (t.id === taskId ? { ...t, progress: data.task.progress } : t)));
        router.refresh();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const openEditTask = (task: Task) => {
    setEditingTaskId(task.id);
    setTaskTitle(task.title);
    setTaskDesc(task.description || "");
    setTaskDueDate(task.dueDate.split("T")[0]);
    setTaskAssigneeId(task.assigneeId || "");
    setTaskFormError("");
    setIsTaskModalOpen(true);
  };

  const handleSaveTask = async () => {
    setTaskFormError("");
    if (!taskTitle.trim()) { setTaskFormError("Task title is required."); return; }
    if (!taskDueDate) { setTaskFormError("Due date is required."); return; }
    setIsLoading(true);

    try {
      const url = editingTaskId ? `/api/tasks/${editingTaskId}` : "/api/tasks";
      const method = editingTaskId ? "PUT" : "POST";
      const payload = editingTaskId
        ? {
            action: "edit",
            title: taskTitle.trim(),
            description: taskDesc,
            dueDate: taskDueDate,
            assigneeId: taskAssigneeId || null,
          }
        : {
            title: taskTitle.trim(),
            description: taskDesc,
            dueDate: taskDueDate,
            projectId: project.id,
            assigneeId: taskAssigneeId || null,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok) {
        if (editingTaskId) {
          setTasks((prev) => prev.map((t) => (t.id === editingTaskId ? { ...t, ...data.task } : t)));
        } else {
          setTasks((prev) => [data.task, ...prev]);
        }
        setTaskTitle("");
        setTaskDesc("");
        setTaskDueDate("");
        setTaskAssigneeId("");
        setEditingTaskId(null);
        setTaskFormError("");
        setIsTaskModalOpen(false);
        router.refresh();
      } else {
        setTaskFormError(data.error || "Failed to save work order.");
      }
    } catch (e) {
      console.error(e);
      setTaskFormError("Network error. Please check your connection.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    if (!confirm(`Delete draft Work Order "${task.title}"? This cannot be undone.`)) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setTasks((prev) => prev.filter((t) => t.id !== task.id));
        router.refresh();
      } else {
        alert(data.error || "Failed to delete work order.");
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  // Change Orders handlers
  const handleCreateChangeOrder = async () => {
    setCoFormError("");
    if (!coTitle.trim()) { setCoFormError("Title is required."); return; }
    if (!coDesc.trim()) { setCoFormError("Description is required."); return; }
    const parsedCost = Number(coCost);
    if (!coCost || !Number.isFinite(parsedCost) || parsedCost <= 0) {
      setCoFormError("Estimated cost must be a positive number greater than 0.");
      return;
    }
    if (project.budget > 0 && coProjectedTotal > coBudgetThreshold) {
      setCoFormError(
        `Denied: Cumulative total ($${coProjectedTotal.toLocaleString()} = ${coProjectedPct}%) exceeds 25% of project budget ($${coBudgetThreshold.toLocaleString()} max).`
      );
      return;
    }
    if (coLetterFile && coLetterFile.size > 10 * 1024 * 1024) {
      setCoFormError("Consultant request letter must be 10 MB or smaller.");
      return;
    }
    setIsLoading(true);

    try {
      const res = await fetch("/api/change-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: coTitle.trim(),
          description: coDesc.trim(),
          estimatedCost: parsedCost,
          projectId: project.id,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setCoFormError(data.error || "Failed to create change order.");
        return;
      }

      let createdCO = data.changeOrder;

      // Upload consultant request letter if selected in the modal
      if (coLetterFile && createdCO?.id) {
        const fd = new FormData();
        fd.append("file", coLetterFile);
        const letterRes = await fetch(`/api/change-orders/${createdCO.id}/letter`, {
          method: "POST",
          body: fd,
        });
        const letterData = await letterRes.json();
        if (letterRes.ok && letterData.changeOrder) {
          createdCO = letterData.changeOrder;
        } else {
          alert(`Change Order created, but letter upload failed: ${letterData.error || "Unknown error"}`);
        }
      }

      setChangeOrders((prev) => [createdCO, ...prev]);
      setCoTitle("");
      setCoDesc("");
      setCoCost("");
      setCoLetterFile(null);
      setCoFormError("");
      setIsCOModalOpen(false);
      router.refresh();
    } catch (e) {
      console.error(e);
      setCoFormError("Network error. Please check your connection.");
    } finally {
      setIsLoading(false);
    }
  };

  const escapeHtml = (val: string | null | undefined) =>
    String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  // Notes handlers
  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle || !noteContent) return;
    setIsLoading(true);

    try {
      const res = await fetch(`/api/projects/${project.id}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: noteTitle, content: noteContent }),
      });

      const data = await res.json();
      if (res.ok) {
        setNotes([data.note, ...notes]);
        setNoteTitle("");
        setNoteContent("");
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  // Helpers
  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(val);
  };

  const getCOStatusBadgeStyle = (status: string) => {
    switch (status) {
      case "APPROVED":
        return { backgroundColor: "rgba(34, 197, 94, 0.15)", color: "var(--success)" };
      case "REJECTED":
        return { backgroundColor: "rgba(239, 68, 68, 0.15)", color: "var(--error)" };
      default:
        return { backgroundColor: "rgba(234, 179, 8, 0.15)", color: "var(--warning)" };
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Tab Menu Header */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--border)", gap: "8px", overflowX: "auto", paddingBottom: "4px" }}>
        {[
          { id: "dashboard",  label: "📊 Overview" },
          ...(isHeadOffice ? [{ id: "crew", label: "👷 Team" }] : []),
          { id: "daily-logs", label: "📋 Daily Logs" },
          ...(!isOE ? [{ id: "inventory", label: "📦 Inventory" }] : []),
          { id: "reports",    label: "📝 Reports" },
          { id: "documents",  label: "📁 Documents" },
          ...(isTopRole ? [{ id: "schedule", label: "📅 Schedule" }] : []),
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className="btn"
            style={{
              padding: "10px 16px",
              borderRadius: "var(--radius-sm)",
              backgroundColor: activeTab === tab.id ? "var(--accent)" : "transparent",
              color: activeTab === tab.id ? "white" : "var(--text-secondary)",
              border: "none",
              fontWeight: 600,
              fontSize: "13px",
              whiteSpace: "nowrap",
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── TAB CONTENT ── */}
      <div className="animate-fade-in" style={{ minHeight: "60vh" }}>

        {/* OVERVIEW */}
        {activeTab === "dashboard" && (() => {
          const approvedCOs = changeOrders.filter(co => co.status === "APPROVED");
          const coBudget = project.budget + approvedCOs.reduce((s, co) => s + co.estimatedCost, 0);
          const displayRevisedBudget = project.revisedBudget ?? coBudget;
          const physicalProgress = tasks.length > 0 ? Math.round(tasks.reduce((s, t) => s + t.progress, 0) / tasks.length) : 0;
          const today = new Date();
          const endDate = project.endDate ? new Date(project.endDate) : null;
          const lagDays = endDate ? Math.round((today.getTime() - endDate.getTime()) / (1000 * 60 * 60 * 24)) : null;
          const isOverdue = lagDays !== null && lagDays > 0;

          // Live Financial Status from Daily Reports
          const financeReports = initialReports.filter(
            (r: any) => r.dailyCost !== null && r.dailyCost !== undefined || r.dailyProfit !== null && r.dailyProfit !== undefined
          );
          const costBalance = financeReports.reduce((s: number, r: any) => s + (Number(r.dailyCost) || 0), 0);
          const workDoneEarnings = financeReports.reduce((s: number, r: any) => s + (Number(r.dailyProfit) || 0), 0);
          const profitBalance = workDoneEarnings - costBalance;
          const isProfitable = profitBalance >= 0;
          const marginPct = workDoneEarnings > 0 ? ((profitBalance / workDoneEarnings) * 100).toFixed(1) : "0.0";

          // Master Schedule Baseline summary
          const wbsRows = Array.isArray(initialSchedule?.parsedWbs) ? (initialSchedule!.parsedWbs as any[]) : [];
          const resourceRows = Array.isArray(initialSchedule?.parsedResources) ? (initialSchedule!.parsedResources as any[]) : [];
          const budgetRows = Array.isArray(initialSchedule?.parsedBudget) ? (initialSchedule!.parsedBudget as any[]) : [];
          const hasSchedule = !!initialSchedule && (wbsRows.length > 0 || resourceRows.length > 0 || budgetRows.length > 0);
          const plannedScheduleBudget = budgetRows.reduce((sum: number, row: any) => {
            if (!row || typeof row !== "object") return sum;
            const key = Object.keys(row).find((k) => /budget|amount|cost|total|value/i.test(k));
            const num = key ? Number(String(row[key]).replace(/[^0-9.-]/g, "")) : NaN;
            return sum + (Number.isFinite(num) ? num : 0);
          }, 0);

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
              {/* Category badge + Edit button */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <span style={{ padding: "4px 14px", borderRadius: "var(--radius-full)", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px", backgroundColor: project.category === "HIGHWAY" ? "rgba(251,146,60,0.15)" : project.category === "INFRASTRUCTURE" ? "rgba(99,102,241,0.15)" : "rgba(34,197,94,0.15)", color: project.category === "HIGHWAY" ? "#fb923c" : project.category === "INFRASTRUCTURE" ? "var(--accent)" : "var(--success)" }}>
                    {project.category === "HIGHWAY" ? "🛣️ Highway" : project.category === "INFRASTRUCTURE" ? "🏗️ Infrastructure" : "🏢 Building"}
                  </span>
                  <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Project Classification</span>
                </div>
                {isTopRole && (
                  <EditProjectPanel project={project} />
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "24px", alignItems: "start" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                  {/* Specs */}
                  <section className="glass-panel" style={{ padding: "24px" }}>
                    <h4 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "16px" }}>Project Specifications</h4>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px" }}>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Manager</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{project.manager.firstName} {project.manager.lastName}</span></div>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Baseline Budget</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{formatCurrency(project.budget)}</span></div>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Location</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{project.location}</span></div>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Status</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{project.status.replace(/_/g, " ")}</span></div>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Start Date</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{project.startDate}</span></div>
                      <div><span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>End Date</span><span style={{ fontSize: "14px", fontWeight: 600 }}>{project.endDate ?? "TBD"}</span></div>
                      {project.revisedBudget && (
                        <div style={{ gridColumn: "1 / -1", padding: "10px 14px", background: "rgba(99,102,241,0.08)", borderRadius: "var(--radius-sm)", border: "1px solid var(--accent)" }}>
                          <span style={{ display: "block", fontSize: "11px", color: "var(--accent)", textTransform: "uppercase", fontWeight: 700 }}>Contract Revised Budget</span>
                          <span style={{ fontSize: "16px", fontWeight: 800, color: "var(--accent)" }}>{formatCurrency(project.revisedBudget)}</span>
                          <span style={{ fontSize: "11px", color: "var(--text-muted)", marginLeft: "8px" }}>Δ {formatCurrency(project.revisedBudget - project.budget)} from baseline</span>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Progress Matrix */}
                  <section className="glass-panel" style={{ padding: "24px" }}>
                    <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>📈 Executive Progress Matrix</h4>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
                      <div style={{ padding: "16px", background: "var(--bg-base)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)" }}>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "8px" }}>Budget Comparison</div>
                        <div style={{ fontSize: "12px", display: "flex", justifyContent: "space-between", marginBottom: "4px" }}><span style={{ color: "var(--text-secondary)" }}>Baseline:</span><span style={{ fontWeight: 700 }}>{formatCurrency(project.budget)}</span></div>
                        {project.revisedBudget && (
                          <div style={{ fontSize: "12px", display: "flex", justifyContent: "space-between", marginBottom: "4px" }}><span style={{ color: "var(--accent)" }}>Contract Revised:</span><span style={{ fontWeight: 700, color: "var(--accent)" }}>{formatCurrency(project.revisedBudget)}</span></div>
                        )}
                        <div style={{ fontSize: "12px", display: "flex", justifyContent: "space-between", marginBottom: "4px" }}><span style={{ color: "var(--text-secondary)" }}>Revised (w/ COs):</span><span style={{ fontWeight: 700, color: coBudget > project.budget ? "var(--warning)" : "var(--success)" }}>{formatCurrency(coBudget)}</span></div>
                        <div style={{ fontSize: "11px", borderTop: "1px solid var(--border)", paddingTop: "4px", marginTop: "4px", display: "flex", justifyContent: "space-between" }}><span style={{ color: "var(--text-muted)" }}>CO Additions:</span><span style={{ color: "var(--accent)" }}>+{formatCurrency(coBudget - project.budget)}</span></div>
                        {hasSchedule && plannedScheduleBudget > 0 && (
                          <div style={{ fontSize: "11px", marginTop: "4px", display: "flex", justifyContent: "space-between" }}>
                            <span style={{ color: "var(--text-muted)" }}>Schedule Budget:</span>
                            <span style={{ fontWeight: 600 }}>{formatCurrency(plannedScheduleBudget)}</span>
                          </div>
                        )}
                      </div>
                      <div style={{ padding: "16px", background: "var(--bg-base)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)" }}>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "8px" }}>Physical Progress</div>
                        <div style={{ fontSize: "28px", fontWeight: 800, color: physicalProgress >= 80 ? "var(--success)" : physicalProgress >= 40 ? "var(--accent)" : "var(--warning)" }}>{physicalProgress}%</div>
                        <div style={{ height: "6px", backgroundColor: "var(--border)", borderRadius: "var(--radius-full)", overflow: "hidden", marginTop: "8px" }}><div style={{ height: "100%", width: `${physicalProgress}%`, backgroundColor: physicalProgress >= 80 ? "var(--success)" : physicalProgress >= 40 ? "var(--accent)" : "var(--warning)", transition: "width 0.4s ease" }} /></div>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "6px" }}>Based on {tasks.length} work orders</div>
                        {hasSchedule ? (
                          <div style={{ fontSize: "11px", color: "var(--accent)", marginTop: "6px", fontWeight: 600 }}>
                            📅 Master Schedule Baseline: {wbsRows.length} WBS · {resourceRows.length} Resources · {budgetRows.length} Budget rows
                          </div>
                        ) : (
                          <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "6px", fontStyle: "italic" }}>
                            No Master Schedule uploaded yet.
                          </div>
                        )}
                      </div>

                      {/* Live Financial Status */}
                      <div style={{ gridColumn: "1 / -1", padding: "16px", background: "var(--bg-base)", borderRadius: "var(--radius-sm)", border: `1px solid ${financeReports.length === 0 ? "var(--border)" : isProfitable ? "var(--success)" : "var(--error)"}` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
                          <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>💰 Financial Status (Live Daily Reports)</div>
                          {financeReports.length > 0 && (
                            <span style={{ padding: "2px 10px", borderRadius: "var(--radius-full)", fontSize: "11px", fontWeight: 800, backgroundColor: isProfitable ? "rgba(34,197,94,0.15)" : "rgba(239,68,68,0.15)", color: isProfitable ? "var(--success)" : "var(--error)" }}>
                              {isProfitable ? "🟢 PROFIT" : "🔴 LOSS"} ({marginPct}% margin)
                            </span>
                          )}
                        </div>
                        {financeReports.length === 0 ? (
                          <p style={{ fontSize: "12px", color: "var(--text-muted)", margin: 0, fontStyle: "italic" }}>
                            No financial entries encoded in Daily Reports yet.
                          </p>
                        ) : (
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
                            <div>
                              <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Cost Balance (Expenses)</div>
                              <div style={{ fontSize: "16px", fontWeight: 800, color: "var(--error)" }}>{formatCurrency(costBalance)}</div>
                            </div>
                            <div>
                              <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Work Done / Earnings</div>
                              <div style={{ fontSize: "16px", fontWeight: 800, color: "var(--success)" }}>{formatCurrency(workDoneEarnings)}</div>
                            </div>
                            <div>
                              <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Profit Balance (Net P&amp;L)</div>
                              <div style={{ fontSize: "16px", fontWeight: 800, color: isProfitable ? "var(--success)" : "var(--error)" }}>{formatCurrency(profitBalance)}</div>
                            </div>
                            <div>
                              <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Budget Used (vs Revised)</div>
                              <div style={{ fontSize: "16px", fontWeight: 800, color: displayRevisedBudget > 0 && costBalance > displayRevisedBudget ? "var(--error)" : "var(--text-primary)" }}>
                                {displayRevisedBudget > 0 ? `${((costBalance / displayRevisedBudget) * 100).toFixed(1)}%` : "N/A"}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Lag Analysis — Master Schedule baseline + inline Lag Reason */}
                  <section className="glass-panel" style={{ padding: "24px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
                      <h4 style={{ fontSize: "14px", fontWeight: 700, margin: 0 }}>⏱️ Schedule Lag Analysis</h4>
                      {isTopRole && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("schedule")}
                          className="btn btn-secondary"
                          style={{ fontSize: "11px", padding: "4px 10px" }}
                        >
                          {hasSchedule ? "📅 View Master Schedule" : "📤 Upload Master Schedule"}
                        </button>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "16px" }}>
                      <div style={{ padding: "12px 20px", borderRadius: "var(--radius-sm)", backgroundColor: isOverdue ? "rgba(239,68,68,0.08)" : lagDays === null ? "var(--bg-base)" : "rgba(34,197,94,0.08)", border: `1px solid ${isOverdue ? "var(--error)" : lagDays === null ? "var(--border)" : "var(--success)"}` }}>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase" }}>Schedule Variance</div>
                        <div style={{ fontSize: "20px", fontWeight: 800, color: isOverdue ? "var(--error)" : lagDays === null ? "var(--text-secondary)" : "var(--success)" }}>
                          {lagDays === null ? "No end date set" : isOverdue ? `+${lagDays} days behind schedule` : lagDays === 0 ? "On schedule" : `-${Math.abs(lagDays)} days ahead`}
                        </div>
                      </div>
                      {hasSchedule && initialSchedule && (
                        <div style={{ padding: "12px 16px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(99,102,241,0.08)", border: "1px solid var(--accent)" }}>
                          <div style={{ fontSize: "11px", color: "var(--accent)", textTransform: "uppercase", fontWeight: 700 }}>Reference Baseline</div>
                          <div style={{ fontSize: "13px", fontWeight: 700, marginTop: "2px" }}>{initialSchedule.fileName}</div>
                          <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>
                            {wbsRows.length} WBS items · Updated {new Date(initialSchedule.updatedAt).toLocaleDateString()}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Latest lag reason from daily reports — read-only */}
                    <div style={{ padding: "14px 16px", borderRadius: "var(--radius-sm)", background: "var(--bg-base)", border: "1px solid var(--border)", marginBottom: isTopRole ? "14px" : 0 }}>
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "6px" }}>📋 Latest Lag Reason (from Daily Report)</div>
                      {latestLagReason ? (
                        <>
                          <p style={{ fontSize: "13px", color: "var(--text-primary)", lineHeight: "1.6", margin: 0 }}>{latestLagReason.text}</p>
                          <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "6px" }}>Reported: {new Date(latestLagReason.reportDate).toLocaleDateString("en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric" })}</div>
                        </>
                      ) : (
                        <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0, fontStyle: "italic" }}>No lag reason logged yet. Site/Office Engineers can add one in the Daily Report form.</p>
                      )}
                    </div>

                    {/* Inline Project Lag Reason updater (PM / Head Office) */}
                    {isTopRole ? (
                      <div style={{ padding: "14px 16px", borderRadius: "var(--radius-sm)", background: "var(--bg-base)", border: "1px solid var(--border)" }}>
                        <label style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700, marginBottom: "8px" }}>
                          ✏️ Executive Lag Reason Note (Audit Trail)
                        </label>
                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                          <textarea
                            rows={2}
                            value={lagReasonInput}
                            onChange={(e) => setLagReasonInput(e.target.value)}
                            placeholder="Record root cause of schedule variance for executive auditing..."
                            style={{ flex: "1 1 260px", padding: "8px 10px", fontSize: "13px", fontFamily: "inherit", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-primary)" }}
                          />
                          <button
                            type="button"
                            onClick={handleSaveLagReason}
                            disabled={lagSaving}
                            className="btn btn-primary"
                            style={{ alignSelf: "flex-end", fontSize: "12px", padding: "8px 14px", backgroundColor: "var(--accent)", border: "none" }}
                          >
                            {lagSaving ? "Saving..." : "Save Note"}
                          </button>
                        </div>
                        {lagMessage && (
                          <div style={{ marginTop: "6px", fontSize: "11px", fontWeight: 600, color: lagMessage.type === "ok" ? "var(--success)" : "var(--error)" }}>
                            {lagMessage.text}
                          </div>
                        )}
                      </div>
                    ) : project.lagReason ? (
                      <div style={{ marginTop: "12px", padding: "12px 16px", borderRadius: "var(--radius-sm)", background: "var(--bg-base)", border: "1px solid var(--border)" }}>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "4px" }}>Executive Lag Reason Note</div>
                        <p style={{ fontSize: "13px", color: "var(--text-primary)", margin: 0 }}>{project.lagReason}</p>
                      </div>
                    ) : null}
                  </section>
                </div>

                <section className="glass-panel" style={{ padding: "24px" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>Project Team</h4>
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "10px", background: "var(--bg-base)", borderRadius: "var(--radius-sm)" }}>
                      <div style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "13px" }}>{project.manager.firstName[0]}</div>
                      <div><div style={{ fontSize: "13px", fontWeight: 600 }}>{project.manager.firstName} {project.manager.lastName}</div><div style={{ fontSize: "11px", color: "var(--text-muted)" }}>Project Manager</div></div>
                    </div>
                    {project.engineers.map(e => (
                      <div key={e.id} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "10px", background: "var(--bg-base)", borderRadius: "var(--radius-sm)" }}>
                        <div style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(99,102,241,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "13px" }}>{e.firstName[0]}</div>
                        <div><div style={{ fontSize: "13px", fontWeight: 600 }}>{e.firstName} {e.lastName}</div><div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{e.role.replace(/_/g, " ")}</div></div>
                      </div>
                    ))}
                  </div>
                  {project.description && (
                    <div style={{ marginTop: "16px", paddingTop: "16px", borderTop: "1px solid var(--border)" }}>
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "6px" }}>Description</div>
                      <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: "1.6" }}>{project.description}</p>
                    </div>
                  )}
                </section>
              </div>
            </div>
          );
        })()}


        {/* TEAM — Head Office only */}
        {isHeadOffice && activeTab === "crew" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Project Team</h4>
                <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>Assign or remove engineers and field roles from this project.</p>
              </div>
            </div>

            {/* Current team */}
            <section className="glass-panel" style={{ padding: "20px" }}>
              <h5 style={{ fontSize: "13px", fontWeight: 700, marginBottom: "14px", color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.5px" }}>Current Team ({localEngineers.length + 1})</h5>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "12px" }}>
                {/* Manager — can't be removed here */}
                <div style={{ padding: "14px 18px", display: "flex", alignItems: "center", gap: "14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                  <div style={{ width: 40, height: 40, borderRadius: "50%", background: "#8b5cf6", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: "16px", color: "#fff", flexShrink: 0 }}>{project.manager.firstName[0]}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", fontWeight: 700 }}>{project.manager.firstName} {project.manager.lastName}</div>
                    <div style={{ fontSize: "11px", color: "#8b5cf6", marginTop: "2px" }}>Project Manager</div>
                  </div>
                  <span style={{ fontSize: "10px", padding: "2px 8px", borderRadius: "var(--radius-full)", background: "rgba(139,92,246,0.15)", color: "#8b5cf6", fontWeight: 700 }}>PM</span>
                </div>

                {localEngineers.map(member => (
                  <div key={member.id} style={{ padding: "14px 18px", display: "flex", alignItems: "center", gap: "14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                    <div style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: "16px", color: "#fff", flexShrink: 0 }}>{member.firstName[0]}</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: "13px", fontWeight: 700 }}>{member.firstName} {member.lastName}</div>
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>{member.role.replace(/_/g, " ")}</div>
                      <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>{member.email}</div>
                    </div>
                    <button
                      onClick={async () => {
                        const res = await fetch(`/api/projects/${project.id}/team`, {
                          method: "DELETE",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ userId: member.id }),
                        });
                        if (res.ok) {
                          setLocalEngineers(prev => prev.filter(e => e.id !== member.id));
                          setAllUsers(prev => prev.map(u => u.id === member.id ? { ...u, isAssigned: false } : u));
                        } else {
                          const d = await res.json();
                          alert(d.error || "Failed to remove member.");
                        }
                      }}
                      style={{ padding: "4px 10px", fontSize: "11px", borderRadius: "var(--radius-sm)", border: "1px solid var(--error)", color: "var(--error)", background: "none", cursor: "pointer", flexShrink: 0 }}
                    >✕ Remove</button>
                  </div>
                ))}
              </div>
            </section>

            {/* Add member panel */}
            <section className="glass-panel" style={{ padding: "20px" }}>
              <h5 style={{ fontSize: "13px", fontWeight: 700, marginBottom: "14px", color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.5px" }}>Add Team Member</h5>
              <div style={{ display: "flex", gap: "10px", marginBottom: "16px" }}>
                <input
                  type="text"
                  placeholder="Search by name, email, or role..."
                  value={teamSearch}
                  onChange={e => setTeamSearch(e.target.value)}
                  style={{ flex: 1, padding: "8px 12px", fontSize: "13px" }}
                />
                <button
                  onClick={loadTeamUsers}
                  disabled={teamLoading}
                  className="btn btn-secondary"
                  style={{ fontSize: "12px", padding: "8px 16px" }}
                >
                  {teamLoading ? "Loading..." : allUsers.length === 0 ? "Load Users" : "Refresh"}
                </button>
              </div>

              {allUsers.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "320px", overflowY: "auto" }}>
                  {allUsers
                    .filter(u => {
                      const q = teamSearch.toLowerCase();
                      return !q || `${u.firstName} ${u.lastName} ${u.email} ${u.role}`.toLowerCase().includes(q);
                    })
                    .filter(u => u.id !== project.manager.id)
                    .map(u => (
                      <div key={u.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                        <div style={{ width: 32, height: 32, borderRadius: "50%", background: u.isAssigned ? "var(--success)" : "var(--border)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "13px", color: u.isAssigned ? "#fff" : "var(--text-muted)", flexShrink: 0 }}>{u.firstName[0]}</div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: "13px", fontWeight: 600 }}>{u.firstName} {u.lastName}</div>
                          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>{u.role.replace(/_/g, " ")} · {u.email}</div>
                        </div>
                        {u.isAssigned ? (
                          <span style={{ fontSize: "11px", padding: "3px 10px", borderRadius: "var(--radius-full)", background: "rgba(34,197,94,0.15)", color: "var(--success)", fontWeight: 700 }}>✓ Assigned</span>
                        ) : (
                          <button
                            onClick={async () => {
                              const res = await fetch(`/api/projects/${project.id}/team`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ userId: u.id }),
                              });
                              if (res.ok) {
                                const d = await res.json();
                                setLocalEngineers(d.engineers);
                                setAllUsers(prev => prev.map(x => x.id === u.id ? { ...x, isAssigned: true } : x));
                              } else {
                                const d = await res.json();
                                alert(d.error || "Failed to add member.");
                              }
                            }}
                            className="btn btn-primary"
                            style={{ fontSize: "11px", padding: "4px 12px", backgroundColor: "var(--accent)", border: "none" }}
                          >+ Add</button>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* DAILY LOGS with sub-tabs */}
        {activeTab === "daily-logs" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0" }}>
            {/* Sub-Tab Nav */}
            <div style={{ display: "flex", gap: "4px", overflowX: "auto", marginBottom: "24px", borderBottom: "2px solid var(--border)" }}>
              {[
                { id: "qc-log",        label: "📋 QC Log" },
                { id: "work-orders",   label: "🔧 Work Orders" },
                { id: "change-orders", label: "💸 Change Orders" },
                { id: "notes",         label: "📓 Notes" },
                { id: "visitors",      label: "👥 Visitors" },
                { id: "inspection",    label: "🔍 Inspection" },
              ].map(sub => (
                <button key={sub.id} onClick={() => setDailySubTab(sub.id as any)} style={{ padding: "10px 16px", background: "none", border: "none", borderBottom: dailySubTab === sub.id ? "2px solid var(--accent)" : "2px solid transparent", marginBottom: "-2px", fontWeight: 700, fontSize: "13px", color: dailySubTab === sub.id ? "var(--accent)" : "var(--text-secondary)", cursor: "pointer", whiteSpace: "nowrap", transition: "all 0.15s ease" }}>
                  {sub.label}
                </button>
              ))}
            </div>

            {/* QC LOG */}
            {dailySubTab === "qc-log" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                <div>
                  <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Daily Quality Control Log</h4>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>Office Engineers submit daily equipment, manpower, and activity logs. Project Managers review and approve.</p>
                </div>
                <ReportsDashboard initialReports={initialReports.filter(r => r.project.id === project.id)} projects={[project as any]} currentUser={{ id: currentUser.id, role: currentUser.role, firstName: currentUser.firstName, lastName: currentUser.lastName }} />
              </div>
            )}

            {/* WORK ORDERS */}
            {dailySubTab === "work-orders" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Work Orders</h4>
                    <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>5-stage pipeline: CE → Site Engineer → CE QC → PM Approval → Consultant Review.</p>
                  </div>
                  {(isCE) && <button onClick={() => setIsTaskModalOpen(true)} className="btn btn-primary" style={{ backgroundColor: "var(--accent)", border: "none" }}>+ New Work Order</button>}
                </div>

                {/* Pipeline stages legend */}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", fontSize: "10px" }}>
                  {[
                    { stage: "INITIATED", label: "Initiated", color: "#6366f1" },
                    { stage: "SE_EXECUTION", label: "SE Executing", color: "#f59e0b" },
                    { stage: "CE_QC_REVIEW", label: "CE QC Review", color: "#3b82f6" },
                    { stage: "PM_APPROVAL", label: "PM Approval", color: "#8b5cf6" },
                    { stage: "CONSULTANT_REVIEW", label: "Consultant", color: "#14b8a6" },
                    { stage: "COMPLETED", label: "Completed", color: "#22c55e" },
                  ].map(s => (
                    <span key={s.stage} style={{ padding: "3px 10px", borderRadius: "var(--radius-full)", background: `${s.color}22`, color: s.color, fontWeight: 700, border: `1px solid ${s.color}44` }}>{s.label}</span>
                  ))}
                </div>

                {tasks.length === 0 ? (
                  <div className="glass-panel" style={{ padding: "40px", textAlign: "center", color: "var(--text-muted)" }}><div style={{ fontSize: "36px", marginBottom: "8px" }}>🔧</div><p>No work orders yet. Construction Engineers can create them.</p></div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                    {tasks.map(task => {
                      const stageColors: Record<string, { bg: string; color: string }> = {
                        INITIATED:         { bg: "#6366f122", color: "#6366f1" },
                        SE_EXECUTION:      { bg: "#f59e0b22", color: "#f59e0b" },
                        CE_QC_REVIEW:      { bg: "#3b82f622", color: "#3b82f6" },
                        PM_APPROVAL:       { bg: "#8b5cf622", color: "#8b5cf6" },
                        CONSULTANT_REVIEW: { bg: "#14b8a622", color: "#14b8a6" },
                        COMPLETED:         { bg: "#22c55e22", color: "#22c55e" },
                      };
                      const stageLabels: Record<string, string> = {
                        INITIATED: "Initiated (CE)", SE_EXECUTION: "SE Executing", CE_QC_REVIEW: "CE QC Review", PM_APPROVAL: "PM Approval", CONSULTANT_REVIEW: "Consultant Review", COMPLETED: "Completed",
                      };
                      const awaitingLabels: Record<string, string> = {
                        INITIATED: "Construction Engineer to submit",
                        SE_EXECUTION: "Site Engineer to review & submit back",
                        CE_QC_REVIEW: "Construction Engineer to verify QC",
                        PM_APPROVAL: "Project Manager to approve/reject",
                        CONSULTANT_REVIEW: "Consultant (Leadership) to accept/reject",
                        COMPLETED: "Work Order Completed",
                      };
                      const actionLabels: Record<string, string> = {
                        CREATE: "Created Work Order",
                        ADD_COMMENT: "Comment Added",
                        submit_to_se: "Submitted to Site Engineer",
                        se_submit_to_ce: "Submitted back to CE",
                        se_return_to_ce: "Returned to CE",
                        ce_approve_to_pm: "Final QC Verified → PM",
                        ce_return_to_se: "Returned to Site Engineer",
                        pm_approve: "Approved by PM → Consultant",
                        pm_return: "Returned for Correction",
                        pm_reject: "Rejected by PM",
                        consultant_accept: "Accepted & Completed by Consultant",
                        consultant_reject: "Rejected by Consultant → PM",
                      };
                      const sc = stageColors[task.workflowStage] || { bg: "var(--bg-base)", color: "var(--text-secondary)" };

                      const doAction = async (action: string) => {
                        let returnReason = "";
                        if (action.includes("return") || action.includes("reject")) {
                          const msg = action.includes("reject") ? "rejection" : "return";
                          const val = prompt(`Please enter a ${msg} reason (required):`);
                          if (val === null) return; // cancelled
                          if (!val.trim()) {
                            alert("A reason is required to reject or return this work order.");
                            return;
                          }
                          returnReason = val.trim();
                        }

                        const res = await fetch(`/api/tasks/${task.id}`, {
                          method: "PUT",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action, returnReason }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          setTasks(tasks.map(t => t.id === task.id ? { ...t, ...data.task } : t));
                          router.refresh();
                        } else {
                          alert(data.error || "Action failed.");
                        }
                      };

                      const addComment = async () => {
                        const content = newComments[task.id] || "";
                        if (!content.trim()) return;

                        const res = await fetch(`/api/tasks/${task.id}/comments`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ content: content.trim() }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          const updatedComments = [...(task.comments || []), data.comment];
                          const updatedHistory = data.historyEntry
                            ? [data.historyEntry, ...(task.history || [])]
                            : task.history;
                          setTasks(tasks.map(t => t.id === task.id ? { ...t, comments: updatedComments, history: updatedHistory } : t));
                          setNewComments({ ...newComments, [task.id]: "" });
                        } else {
                          alert(data.error || "Failed to add comment.");
                        }
                      };

                      const isPmApprovedOrDone =
                        task.workflowStage === "CONSULTANT_REVIEW" ||
                        task.workflowStage === "COMPLETED" ||
                        task.status === "APPROVED" ||
                        task.status === "COMPLETED";

                      const canEditThisTask =
                        isCE &&
                        (!task.creatorId || task.creatorId === currentUser.id) &&
                        task.workflowStage === "INITIATED";

                      const canDeleteThisTask =
                        canEditThisTask && task.status === "DRAFT";

                      const handleWOPrint = async () => {
                        const refCode = `WO-${task.id.slice(-8).toUpperCase()}`;
                        const metaParams = new URLSearchParams({
                          projectId: project.id,
                          title: "Work Order Form",
                          ref: refCode,
                          status: `${task.status.replace(/_/g, " ")} (${stageLabels[task.workflowStage] || task.workflowStage})`,
                        });
                        const metaRes = await fetch(`/api/export-metadata?${metaParams.toString()}`);
                        if (!metaRes.ok) {
                          const err = await metaRes.json().catch(() => ({}));
                          alert(err.error || "Not authorized to export this Work Order.");
                          return;
                        }
                        const { metadata } = (await metaRes.json()) as { metadata: ExportMetadata };

                        const win = window.open("", "_blank");
                        if (!win) {
                          alert("Pop-up blocked. Please allow pop-ups to print this Work Order.");
                          return;
                        }
                        const chronologicalHistory = (task.history || []).slice().reverse();
                        const findLatestAction = (actions: string[]) => {
                          for (let i = chronologicalHistory.length - 1; i >= 0; i--) {
                            if (actions.includes(chronologicalHistory[i].action)) {
                              return chronologicalHistory[i];
                            }
                          }
                          return null;
                        };

                        const ceEntry =
                          findLatestAction(["ce_approve_to_pm"]) ||
                          findLatestAction(["submit_to_se"]) ||
                          findLatestAction(["CREATE"]);
                        const seEntry = findLatestAction(["se_submit_to_ce"]);
                        const pmEntry = findLatestAction(["pm_approve"]);
                        const consultantEntry = findLatestAction(["consultant_accept"]);

                        const buildSigBlock = (
                          roleTitle: string,
                          statusLabel: string,
                          entry: { actorName: string; actorRole: string; createdAt: string; action: string } | null,
                          fallbackName?: string | null
                        ) => {
                          if (entry) {
                            const signedDate = new Date(entry.createdAt).toLocaleString();
                            const isFinalSign =
                              entry.action === "ce_approve_to_pm" ||
                              entry.action === "se_submit_to_ce" ||
                              entry.action === "pm_approve" ||
                              entry.action === "consultant_accept";
                            const stampColor = isFinalSign ? "#047857" : "#4338ca";
                            const stampBg = isFinalSign ? "#ecfdf5" : "#eef2ff";
                            const stampBorder = isFinalSign ? "#10b981" : "#6366f1";
                            const badgeText = isFinalSign ? statusLabel : "INITIATED";

                            return `<div class="sig-card signed" style="border-color:${stampBorder}">
                              <div class="sig-role">${escapeHtml(roleTitle)}</div>
                              <div class="sig-stamp" style="color:${stampColor};border-color:${stampBorder};background:${stampBg}">✓ ${escapeHtml(badgeText)}</div>
                              <div class="sig-cursive">${escapeHtml(entry.actorName)}</div>
                              <div class="sig-line">
                                <div class="sig-name">${escapeHtml(entry.actorName)}</div>
                                <div class="sig-meta">${escapeHtml(entry.actorRole.replace(/_/g, " "))}</div>
                                <div class="sig-date">Signed: ${escapeHtml(signedDate)}</div>
                              </div>
                            </div>`;
                          }

                          return `<div class="sig-card pending">
                            <div class="sig-role">${escapeHtml(roleTitle)}</div>
                            <div class="sig-stamp-pending">PENDING</div>
                            <div class="sig-blank"></div>
                            <div class="sig-line">
                              <div class="sig-name">${fallbackName ? escapeHtml(fallbackName) : "______________________"}</div>
                              <div class="sig-meta">Awaiting Signature</div>
                              <div class="sig-date">Date: ____/____/______</div>
                            </div>
                          </div>`;
                        };

                        const creatorName = task.creator ? `${task.creator.firstName} ${task.creator.lastName}` : "";
                        const pmFallback = `${project.manager.firstName} ${project.manager.lastName}`;
                        const assigneeName = task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : "Unassigned";

                        win.document.write(`<!DOCTYPE html><html><head>
                          <title>Work Order — ${escapeHtml(task.title)}</title>
                          <style>
                            ${getExportPrintStyles()}
                            body{font-family:Arial,sans-serif;max-width:860px;margin:24px auto;color:#111;padding:0 16px}
                            table{width:100%;border-collapse:collapse;margin-top:12px}
                            td{padding:8px 12px;border:1px solid #ccc;font-size:12px;text-align:left;vertical-align:top}
                            .kv td:first-child{font-weight:700;background:#f5f5f5;width:190px}
                            .sec{margin-top:24px}
                            .sec-t{font-weight:700;font-size:13px;border-bottom:1px solid #ccc;padding-bottom:5px;margin-bottom:12px;text-transform:uppercase;letter-spacing:0.4px}
                            .sig{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px}
                            .sig-card{border:1px solid #cbd5e1;border-radius:6px;padding:10px;display:flex;flex-direction:column;justify-content:space-between;min-height:150px;background:#fff;page-break-inside:avoid}
                            .sig-card.pending{border-style:dashed;background:#fafafa}
                            .sig-role{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.3px;color:#0f172a;text-align:center}
                            .sig-stamp{display:inline-block;margin:6px auto 2px;padding:2px 8px;border:1.5px solid #10b981;border-radius:4px;font-size:9px;font-weight:800;letter-spacing:0.8px;transform:rotate(-2deg)}
                            .sig-stamp-pending{display:inline-block;margin:6px auto 2px;padding:2px 8px;border:1px dashed #94a3b8;border-radius:4px;font-size:9px;font-weight:700;letter-spacing:0.8px;color:#64748b}
                            .sig-cursive{font-family:'Brush Script MT','Segoe Script','Lucida Handwriting',Georgia,serif;font-style:italic;font-size:20px;color:#1e3a8a;text-align:center;margin:6px 0 4px;line-height:1.1}
                            .sig-blank{height:28px}
                            .sig-line{border-top:1px solid #334155;padding-top:5px;text-align:center}
                            .sig-name{font-size:11px;font-weight:700;color:#111}
                            .sig-meta{font-size:9px;color:#475569;text-transform:uppercase;margin-top:1px}
                            .sig-date{font-size:9px;color:#64748b;margin-top:2px}
                            @media print{body{margin:10px auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
                          </style></head><body>
                          ${buildPrintHeaderHtml(metadata)}
                          <h2 style="margin:0 0 8px;font-size:18px">${escapeHtml(task.title)}</h2>
                          <table class="kv">
                            <tr><td>Project</td><td>${escapeHtml(project.name)} (${escapeHtml(project.code)})</td></tr>
                            <tr><td>Location</td><td>${escapeHtml(project.location)}</td></tr>
                            <tr><td>Work Order Status</td><td><strong>${escapeHtml(task.status.replace(/_/g, " "))}</strong></td></tr>
                            <tr><td>Pipeline Stage</td><td>${escapeHtml(stageLabels[task.workflowStage] || task.workflowStage)}</td></tr>
                            <tr><td>Due Date</td><td>${escapeHtml(new Date(task.dueDate).toLocaleDateString())}</td></tr>
                            <tr><td>Assigned To</td><td>${escapeHtml(assigneeName)}</td></tr>
                            <tr><td>Created By</td><td>${creatorName ? escapeHtml(creatorName) : "Construction Engineer"}</td></tr>
                            <tr><td>Execution Progress</td><td>${escapeHtml(String(task.progress))}%</td></tr>
                          </table>
                          <div class="sec"><div class="sec-t">Work Scope &amp; Description</div><p style="font-size:12px;line-height:1.6;white-space:pre-wrap">${escapeHtml(task.description || "No description provided.")}</p></div>
                          <div class="sec"><div class="sec-t">Workflow Role Signatures</div>
                            <div class="sig">
                              ${buildSigBlock("Construction Engineer", "VERIFIED", ceEntry, creatorName)}
                              ${buildSigBlock("Site Engineer", "REVIEWED", seEntry)}
                              ${buildSigBlock("Project Manager", "APPROVED", pmEntry, pmFallback)}
                              ${buildSigBlock("Consultant", "ACCEPTED", consultantEntry)}
                            </div>
                          </div>
                          ${buildPrintFooterHtml(metadata)}
                          </body></html>`);
                        win.document.close();
                        win.focus();
                        win.print();
                      };

                      return (
                        <div key={task.id} className="glass-panel" style={{ padding: "20px", display: "flex", flexDirection: "column", gap: "16px", border: `1px solid ${sc.color}33`, position: "relative" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px" }}>
                            <div style={{ flex: 1 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
                                <span style={{ padding: "3px 12px", fontSize: "11px", fontWeight: 800, borderRadius: "var(--radius-full)", backgroundColor: sc.bg, color: sc.color, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                                  {stageLabels[task.workflowStage] || task.workflowStage}
                                </span>
                                {task.status === "REJECTED" && (
                                  <span style={{ padding: "3px 10px", fontSize: "10px", fontWeight: 800, borderRadius: "var(--radius-full)", backgroundColor: "rgba(239,68,68,0.15)", color: "var(--error)", textTransform: "uppercase" }}>
                                    REJECTED
                                  </span>
                                )}
                                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                                  ⏳ {awaitingLabels[task.workflowStage] || "Awaiting action"}
                                </span>
                              </div>
                              <h5 style={{ fontWeight: 700, fontSize: "15px", color: "white" }}>{task.title}</h5>
                              {task.description && <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "6px", lineHeight: "1.4" }}>{task.description}</p>}
                              
                              {task.lastReturnReason && (
                                <div style={{ marginTop: "12px", padding: "10px 14px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(245,158,11,0.08)", borderLeft: "4px solid #f59e0b", color: "#f59e0b", fontSize: "12px", lineHeight: "1.5" }}>
                                  <strong>⚠️ Return/Rejection Reason:</strong> {task.lastReturnReason}
                                </div>
                              )}

                              <div style={{ display: "flex", gap: "16px", fontSize: "11px", color: "var(--text-muted)", marginTop: "12px" }}>
                                <span>📅 Due: {new Date(task.dueDate).toLocaleDateString()}</span>
                                <span>👤 Assignee: {task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : "Unassigned"}</span>
                                {task.creator && <span>✍️ Creator: {task.creator.firstName} {task.creator.lastName} ({task.creator.role.replace(/_/g, " ")})</span>}
                              </div>
                              
                              <div style={{ marginTop: "14px" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "var(--text-secondary)", marginBottom: "6px" }}>
                                  <span>Execution Progress</span><span>{task.progress}%</span>
                                </div>
                                <div style={{ height: "6px", backgroundColor: "var(--border)", borderRadius: "var(--radius-full)", overflow: "hidden" }}>
                                  <div style={{ height: "100%", width: `${task.progress}%`, backgroundColor: task.progress >= 100 ? "var(--success)" : "var(--accent)", transition: "width 0.3s ease" }} />
                                </div>
                              </div>
                            </div>

                            <div style={{ display: "flex", flexDirection: "column", gap: "8px", minWidth: "180px", flexShrink: 0 }}>
                              {isPmApprovedOrDone && (
                                <button onClick={handleWOPrint} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>
                                  🖨️ Print / PDF
                                </button>
                              )}
                              {canEditThisTask && (
                                <button onClick={() => openEditTask(task)} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>
                                  ✏️ Edit Work Order
                                </button>
                              )}
                              {canDeleteThisTask && (
                                <button onClick={() => handleDeleteTask(task)} disabled={isLoading} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px", borderColor: "var(--error)", color: "var(--error)" }}>
                                  🗑️ Delete Draft
                                </button>
                              )}
                              {isCE && task.workflowStage === "INITIATED" && (
                                <button onClick={() => doAction("submit_to_se")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "var(--accent)", border: "none" }}>
                                  📤 Submit to Site Engineer
                                </button>
                              )}
                              {isCE && task.workflowStage === "CE_QC_REVIEW" && (
                                <>
                                  <button onClick={() => doAction("ce_approve_to_pm")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#22c55e", border: "none" }}>
                                    ✅ Verify QC &amp; Send to PM
                                  </button>
                                  <button onClick={() => doAction("ce_return_to_se")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>
                                    ↩ Return to SE
                                  </button>
                                </>
                              )}
                              {isSE && task.workflowStage === "SE_EXECUTION" && (
                                <>
                                  <button onClick={() => doAction("se_submit_to_ce")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#3b82f6", border: "none" }}>
                                    📤 Submit Back to CE
                                  </button>
                                  <button onClick={() => doAction("se_return_to_ce")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>
                                    ↩ Return to CE
                                  </button>
                                </>
                              )}
                              {isPM && currentUser.id === project.manager.id && task.workflowStage === "PM_APPROVAL" && (
                                <>
                                  <button onClick={() => doAction("pm_approve")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#22c55e", border: "none" }}>
                                    ✅ Approve to Consultant
                                  </button>
                                  <button onClick={() => doAction("pm_return")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>
                                    ↩ Return for Correction
                                  </button>
                                  <button onClick={() => doAction("pm_reject")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px", borderColor: "var(--error)", color: "var(--error)" }}>
                                    ✖ Reject Work Order
                                  </button>
                                </>
                              )}
                              {isHeadOffice && task.workflowStage === "CONSULTANT_REVIEW" && task.status === "APPROVED" && (
                                <>
                                  <button onClick={() => doAction("consultant_accept")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#14b8a6", border: "none" }}>
                                    🎉 Consultant Accept &amp; Close
                                  </button>
                                  <button onClick={() => doAction("consultant_reject")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px", borderColor: "var(--error)", color: "var(--error)" }}>
                                    ✖ Reject to PM
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          <div style={{ borderTop: "1px solid var(--border)", paddingTop: "12px", marginTop: "4px" }}>
                            <button
                              onClick={() => setExpandedHistory({ ...expandedHistory, [task.id]: !expandedHistory[task.id] })}
                              style={{ background: "none", border: "none", color: "var(--text-secondary)", fontSize: "12px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: "6px" }}
                            >
                              📜 {expandedHistory[task.id] ? "▼ Hide Audit Log" : `▶ View Audit Log (${task.history?.length || 0})`}
                            </button>

                            {expandedHistory[task.id] && (
                              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "10px", padding: "10px 14px", backgroundColor: "rgba(255,255,255,0.01)", borderRadius: "var(--radius-sm)" }}>
                                {(!task.history || task.history.length === 0) ? (
                                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>No transitions logged.</span>
                                ) : (
                                  (task.history || []).map((h: any, idx: number) => (
                                    <div key={h.id || idx} style={{ fontSize: "11px", display: "flex", flexDirection: "column", gap: "2px", borderBottom: idx < (task.history || []).length - 1 ? "1px dashed var(--border)" : "none", paddingBottom: "8px" }}>
                                      <div style={{ display: "flex", justifyContent: "space-between", color: "var(--text-secondary)" }}>
                                        <strong>{h.actorName} ({h.actorRole.replace(/_/g, " ")})</strong>
                                        <span style={{ color: "var(--text-muted)" }}>{new Date(h.createdAt).toLocaleString()}</span>
                                      </div>
                                      <div style={{ color: "white", marginTop: "2px" }}>
                                        {h.action === "CREATE" ? (
                                          <span style={{ color: "#6366f1", fontWeight: 600 }}>Work Order Created</span>
                                        ) : h.action === "ADD_COMMENT" ? (
                                          <span style={{ color: "var(--text-secondary)", fontWeight: 600 }}>Comment added at {stageLabels[h.fromStage] || h.fromStage}</span>
                                        ) : (
                                          <>
                                            <strong>{actionLabels[h.action] || h.action}:</strong>{" "}
                                            <span style={{ color: "var(--accent)" }}>{stageLabels[h.fromStage] || h.fromStage}</span> → <span style={{ color: "var(--success)" }}>{stageLabels[h.toStage] || h.toStage}</span>
                                          </>
                                        )}
                                      </div>
                                      {h.note && <div style={{ color: "var(--text-muted)", fontStyle: "italic", marginTop: "2px" }}>Reason/Note: "{h.note}"</div>}
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>

                          <div style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
                            <button
                              onClick={() => setExpandedComments({ ...expandedComments, [task.id]: !expandedComments[task.id] })}
                              style={{ background: "none", border: "none", color: "var(--text-secondary)", fontSize: "12px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: "6px" }}
                            >
                              💬 {expandedComments[task.id] ? "▼ Hide Comments" : `▶ View Comments (${task.comments?.length || 0})`}
                            </button>

                            {expandedComments[task.id] && (
                              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "10px" }}>
                                <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px 14px", backgroundColor: "rgba(255,255,255,0.01)", borderRadius: "var(--radius-sm)" }}>
                                  {(!task.comments || task.comments.length === 0) ? (
                                    <span style={{ fontSize: "12px", color: "var(--text-muted)", textAlign: "center" }}>No comments posted.</span>
                                  ) : (
                                    (task.comments || []).map((c: any, idx: number) => (
                                      <div key={c.id || idx} style={{ fontSize: "12px", borderBottom: idx < (task.comments || []).length - 1 ? "1px solid var(--border)" : "none", paddingBottom: "8px" }}>
                                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                                          <strong style={{ color: "var(--accent)" }}>{c.authorName} ({c.authorRole.replace(/_/g, " ")})</strong>
                                          <span style={{ color: "var(--text-muted)", fontSize: "10px" }}>{new Date(c.createdAt).toLocaleString()}</span>
                                        </div>
                                        <p style={{ color: "var(--text-secondary)", lineHeight: "1.4" }}>{c.content}</p>
                                      </div>
                                    ))
                                  )}
                                </div>
                                <div style={{ display: "flex", gap: "8px" }}>
                                  <input
                                    type="text"
                                    placeholder="Type a workflow comment/remark..."
                                    value={newComments[task.id] || ""}
                                    onChange={e => setNewComments({ ...newComments, [task.id]: e.target.value })}
                                    style={{ flex: 1, padding: "6px 12px", fontSize: "12px" }}
                                    onKeyDown={e => { if (e.key === "Enter") addComment(); }}
                                  />
                                  <button
                                    onClick={addComment}
                                    className="btn btn-primary"
                                    style={{ fontSize: "11px", padding: "6px 14px", backgroundColor: "var(--accent)", border: "none" }}
                                  >Send</button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* CHANGE ORDERS */}
            {dailySubTab === "change-orders" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
                  <div>
                    <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Change Orders</h4>
                    <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
                      5-stage pipeline: CE → SE → CE QC → PM Approval → Consultant Review. Consultant request letter required &amp; 25% budget hard gate.
                    </p>
                  </div>
                  {canRequestCO && <button onClick={() => setIsCOModalOpen(true)} className="btn btn-primary" style={{ backgroundColor: "var(--accent)", border: "none" }}>+ New Change Order</button>}
                </div>

                {/* Live 25% Budget Gate Summary */}
                <div className="glass-panel" style={{ padding: "14px 18px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px", borderLeft: `4px solid ${coExistingCommitted > coBudgetThreshold ? "var(--error)" : "var(--accent)"}` }}>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Project Budget</div>
                    <div style={{ fontSize: "15px", fontWeight: 800 }}>{formatCurrency(project.budget)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>25% Max Gate</div>
                    <div style={{ fontSize: "15px", fontWeight: 800 }}>{formatCurrency(coBudgetThreshold)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Committed COs</div>
                    <div style={{ fontSize: "15px", fontWeight: 800, color: coExistingCommitted > coBudgetThreshold ? "var(--error)" : "var(--warning)" }}>
                      {formatCurrency(coExistingCommitted)} ({project.budget > 0 ? ((coExistingCommitted / project.budget) * 100).toFixed(2) : "0.00"}%)
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Remaining Headroom</div>
                    <div style={{ fontSize: "15px", fontWeight: 800, color: coRemainingHeadroom > 0 ? "var(--success)" : "var(--error)" }}>{formatCurrency(coRemainingHeadroom)}</div>
                  </div>
                </div>

                {changeOrders.length === 0 ? (
                  <div className="glass-panel" style={{ padding: "40px", textAlign: "center", color: "var(--text-muted)" }}><div style={{ fontSize: "36px", marginBottom: "8px" }}>💸</div><p>No change orders yet. Construction Engineers can initiate them.</p></div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                    {changeOrders.map(co => {
                      const coStageColors: Record<string, { bg: string; color: string }> = {
                        INITIATED:         { bg: "#6366f122", color: "#6366f1" },
                        SE_EXECUTION:      { bg: "#f59e0b22", color: "#f59e0b" },
                        CE_QC:             { bg: "#3b82f622", color: "#3b82f6" },
                        PM_APPROVAL:       { bg: "#8b5cf622", color: "#8b5cf6" },
                        CONSULTANT_REVIEW: { bg: "#14b8a622", color: "#14b8a6" },
                        COMPLETED:         { bg: "#22c55e22", color: "#22c55e" },
                      };
                      const coStageLabels: Record<string, string> = {
                        INITIATED: "Initiated (CE)", SE_EXECUTION: "SE Reviewing", CE_QC: "CE Final Check",
                        PM_APPROVAL: "PM Approval", CONSULTANT_REVIEW: "Consultant Review", COMPLETED: "Completed",
                      };
                      const coActionLabels: Record<string, string> = {
                        CREATE: "Created Change Order",
                        ADD_COMMENT: "Comment Added",
                        ATTACH_LETTER: "Letter Uploaded",
                        REMOVE_LETTER: "Letter Removed",
                        BUDGET_GATE_DENIED: "Budget Gate Denied (>25%)",
                        submit_to_se: "Submitted to Site Engineer",
                        se_submit_to_ce: "Submitted back to CE",
                        se_return_to_ce: "Returned to CE",
                        ce_approve_to_pm: "Final QC Verified → PM",
                        ce_return_to_se: "Returned to Site Engineer",
                        pm_approve: "Approved by PM → Consultant",
                        pm_return: "Returned for Correction",
                        pm_reject: "Rejected by PM",
                        consultant_accept: "Accepted & Completed by Consultant",
                        consultant_reject: "Rejected by Consultant → PM",
                      };
                      const coAwaitingLabels: Record<string, string> = {
                        INITIATED: "Construction Engineer to attach letter & submit",
                        SE_EXECUTION: "Site Engineer to review & submit back",
                        CE_QC: "Construction Engineer to verify QC",
                        PM_APPROVAL: "Project Manager to approve/reject",
                        CONSULTANT_REVIEW: "Consultant (Leadership) to accept/reject",
                        COMPLETED: "Change Order Completed",
                      };
                      const coSc = coStageColors[co.workflowStage] || { bg: "var(--bg-base)", color: "var(--text-secondary)" };
                      const coPctOfBudget = project.budget > 0 ? ((co.estimatedCost / project.budget) * 100).toFixed(2) : "0.00";
                      const isCoCreator = co.requesterId ? co.requesterId === currentUser.id : true;
                      const canManageThisLetter =
                        co.workflowStage !== "CONSULTANT_REVIEW" &&
                        co.workflowStage !== "COMPLETED" &&
                        ((isCE && isCoCreator && (co.workflowStage === "INITIATED" || co.workflowStage === "CE_QC")) ||
                          (isPM && currentUser.id === project.manager.id && co.workflowStage === "PM_APPROVAL"));

                      const doCOAction = async (action: string) => {
                        let returnReason = "";
                        if (action.includes("return") || action.includes("reject")) {
                          const msg = action.includes("reject") ? "rejection" : "return";
                          const val = prompt(`Please enter a ${msg} reason (required):`);
                          if (val === null) return;
                          if (!val.trim()) {
                            alert("A reason is required to return or reject this change order.");
                            return;
                          }
                          returnReason = val.trim();
                        }
                        const res = await fetch(`/api/change-orders/${co.id}`, {
                          method: "PUT",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action, returnReason }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          setChangeOrders(changeOrders.map(c => c.id === co.id ? { ...c, ...data.changeOrder } : c));
                          router.refresh();
                        } else {
                          alert(data.error || "Action failed.");
                        }
                      };

                      const handleUploadLetter = async (file: File | null) => {
                        if (!file) return;
                        if (file.size > 10 * 1024 * 1024) {
                          alert("File exceeds the 10 MB maximum size limit.");
                          return;
                        }
                        setCoUploadingId(co.id);
                        try {
                          const fd = new FormData();
                          fd.append("file", file);
                          const res = await fetch(`/api/change-orders/${co.id}/letter`, {
                            method: "POST",
                            body: fd,
                          });
                          const data = await res.json();
                          if (res.ok && data.changeOrder) {
                            setChangeOrders(changeOrders.map(c => c.id === co.id ? { ...c, ...data.changeOrder } : c));
                            router.refresh();
                          } else {
                            alert(data.error || "Failed to upload consultant request letter.");
                          }
                        } finally {
                          setCoUploadingId(null);
                        }
                      };

                      const handleRemoveLetter = async () => {
                        if (!confirm("Remove the attached consultant request letter?")) return;
                        setCoUploadingId(co.id);
                        try {
                          const res = await fetch(`/api/change-orders/${co.id}/letter`, {
                            method: "DELETE",
                          });
                          const data = await res.json();
                          if (res.ok && data.changeOrder) {
                            setChangeOrders(changeOrders.map(c => c.id === co.id ? { ...c, ...data.changeOrder } : c));
                            router.refresh();
                          } else {
                            alert(data.error || "Failed to remove letter.");
                          }
                        } finally {
                          setCoUploadingId(null);
                        }
                      };

                      const addCoComment = async () => {
                        const content = newCoComments[co.id] || "";
                        if (!content.trim()) return;
                        const res = await fetch(`/api/change-orders/${co.id}/comments`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ content: content.trim() }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          const updatedComments = [...(co.comments || []), data.comment];
                          const updatedHistory = data.historyEntry ? [data.historyEntry, ...(co.history || [])] : co.history;
                          setChangeOrders(changeOrders.map(c => c.id === co.id ? { ...c, comments: updatedComments, history: updatedHistory } : c));
                          setNewCoComments({ ...newCoComments, [co.id]: "" });
                        } else {
                          alert(data.error || "Failed to add comment.");
                        }
                      };

                      const handleCOPrint = async () => {
                        const refCode = `CO-${co.id.slice(-8).toUpperCase()}`;
                        const metaParams = new URLSearchParams({
                          projectId: project.id,
                          title: "Change Order Form",
                          ref: refCode,
                          status: `${co.status.replace(/_/g, " ")} (${coStageLabels[co.workflowStage] || co.workflowStage})`,
                        });
                        const metaRes = await fetch(`/api/export-metadata?${metaParams.toString()}`);
                        if (!metaRes.ok) {
                          const err = await metaRes.json().catch(() => ({}));
                          alert(err.error || "Not authorized to export this Change Order.");
                          return;
                        }
                        const { metadata } = (await metaRes.json()) as { metadata: ExportMetadata };

                        const win = window.open("", "_blank");
                        if (!win) {
                          alert("Pop-up blocked. Please allow pop-ups to print this Change Order.");
                          return;
                        }
                        const stageOrder = ["INITIATED", "SE_EXECUTION", "CE_QC", "PM_APPROVAL", "CONSULTANT_REVIEW", "COMPLETED"];
                        const stageIdx = stageOrder.indexOf(co.workflowStage);
                        const chronologicalHistory = (co.history || []).slice().reverse();

                        const findLatestAction = (actions: string[]) => {
                          for (let i = chronologicalHistory.length - 1; i >= 0; i--) {
                            if (actions.includes(chronologicalHistory[i].action)) {
                              return chronologicalHistory[i];
                            }
                          }
                          return null;
                        };

                        const ceEntry =
                          findLatestAction(["ce_approve_to_pm"]) ||
                          findLatestAction(["submit_to_se"]) ||
                          findLatestAction(["CREATE"]);
                        const seEntry = findLatestAction(["se_submit_to_ce"]);
                        const pmEntry = findLatestAction(["pm_approve"]);
                        const consultantEntry = findLatestAction(["consultant_accept"]);

                        const buildSigBlock = (
                          roleTitle: string,
                          statusLabel: string,
                          entry: { actorName: string; actorRole: string; createdAt: string; action: string } | null,
                          fallbackName?: string | null
                        ) => {
                          if (entry) {
                            const signedDate = new Date(entry.createdAt).toLocaleString();
                            const isFinalSign =
                              entry.action === "ce_approve_to_pm" ||
                              entry.action === "se_submit_to_ce" ||
                              entry.action === "pm_approve" ||
                              entry.action === "consultant_accept";
                            const stampColor = isFinalSign ? "#047857" : "#4338ca";
                            const stampBg = isFinalSign ? "#ecfdf5" : "#eef2ff";
                            const stampBorder = isFinalSign ? "#10b981" : "#6366f1";
                            const badgeText = isFinalSign ? statusLabel : "INITIATED";

                            return `<div class="sig-card signed" style="border-color:${stampBorder}">
                              <div class="sig-role">${escapeHtml(roleTitle)}</div>
                              <div class="sig-stamp" style="color:${stampColor};border-color:${stampBorder};background:${stampBg}">✓ ${escapeHtml(badgeText)}</div>
                              <div class="sig-cursive">${escapeHtml(entry.actorName)}</div>
                              <div class="sig-line">
                                <div class="sig-name">${escapeHtml(entry.actorName)}</div>
                                <div class="sig-meta">${escapeHtml(entry.actorRole.replace(/_/g, " "))}</div>
                                <div class="sig-date">Signed: ${escapeHtml(signedDate)}</div>
                              </div>
                            </div>`;
                          }

                          return `<div class="sig-card pending">
                            <div class="sig-role">${escapeHtml(roleTitle)}</div>
                            <div class="sig-stamp-pending">PENDING</div>
                            <div class="sig-blank"></div>
                            <div class="sig-line">
                              <div class="sig-name">${fallbackName ? escapeHtml(fallbackName) : "______________________"}</div>
                              <div class="sig-meta">Awaiting Approval</div>
                              <div class="sig-date">Date: ____/____/______</div>
                            </div>
                          </div>`;
                        };

                        const historyRows = chronologicalHistory
                          .map((h) => `<tr>
                            <td>${escapeHtml(new Date(h.createdAt).toLocaleString())}</td>
                            <td>${escapeHtml(h.actorName)} (${escapeHtml(h.actorRole.replace(/_/g, " "))})</td>
                            <td>${escapeHtml(coActionLabels[h.action] || h.action)}</td>
                            <td>${escapeHtml(coStageLabels[h.fromStage] || h.fromStage)} → ${escapeHtml(coStageLabels[h.toStage] || h.toStage)}</td>
                            <td>${escapeHtml(h.note || "—")}</td>
                          </tr>`)
                          .join("");

                        const requesterFullName = `${co.requester.firstName} ${co.requester.lastName}`;
                        const pmFallback = `${project.manager.firstName} ${project.manager.lastName}`;

                        win.document.write(`<!DOCTYPE html><html><head>
                          <title>Change Order — ${escapeHtml(co.title)}</title>
                          <style>
                            ${getExportPrintStyles()}
                            body{font-family:Arial,sans-serif;max-width:860px;margin:24px auto;color:#111;padding:0 16px}
                            table{width:100%;border-collapse:collapse;margin-top:12px}
                            th,td{padding:7px 10px;border:1px solid #ccc;font-size:12px;text-align:left;vertical-align:top}
                            th{background:#f0f0f0;font-weight:700}
                            .kv td:first-child{font-weight:700;background:#f5f5f5;width:190px}
                            .sec{margin-top:22px}
                            .sec-t{font-weight:700;font-size:13px;border-bottom:1px solid #ccc;padding-bottom:5px;margin-bottom:10px;text-transform:uppercase;letter-spacing:0.4px}
                            .wf{display:flex;gap:6px;flex-wrap:wrap}
                            .wf-s{padding:5px 10px;border-radius:4px;font-size:11px;font-weight:700}
                            .sig{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px}
                            .sig-card{border:1px solid #cbd5e1;border-radius:6px;padding:10px;display:flex;flex-direction:column;justify-content:space-between;min-height:150px;background:#fff;page-break-inside:avoid}
                            .sig-card.pending{border-style:dashed;background:#fafafa}
                            .sig-role{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.3px;color:#0f172a;text-align:center}
                            .sig-stamp{display:inline-block;margin:6px auto 2px;padding:2px 8px;border:1.5px solid #10b981;border-radius:4px;font-size:9px;font-weight:800;letter-spacing:0.8px;transform:rotate(-2deg)}
                            .sig-stamp-pending{display:inline-block;margin:6px auto 2px;padding:2px 8px;border:1px dashed #94a3b8;border-radius:4px;font-size:9px;font-weight:700;letter-spacing:0.8px;color:#64748b}
                            .sig-cursive{font-family:'Brush Script MT','Segoe Script','Lucida Handwriting',Georgia,serif;font-style:italic;font-size:20px;color:#1e3a8a;text-align:center;margin:6px 0 4px;line-height:1.1}
                            .sig-blank{height:28px}
                            .sig-line{border-top:1px solid #334155;padding-top:5px;text-align:center}
                            .sig-name{font-size:11px;font-weight:700;color:#111}
                            .sig-meta{font-size:9px;color:#475569;text-transform:uppercase;margin-top:1px}
                            .sig-date{font-size:9px;color:#64748b;margin-top:2px}
                            @media print{body{margin:10px auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
                          </style></head><body>
                          ${buildPrintHeaderHtml(metadata)}
                          <h2 style="margin:0 0 8px;font-size:18px">${escapeHtml(co.title)}</h2>
                          <table class="kv">
                            <tr><td>Project</td><td>${escapeHtml(project.name)} (${escapeHtml(project.code)})</td></tr>
                            <tr><td>Location</td><td>${escapeHtml(project.location)}</td></tr>
                            <tr><td>Project Baseline Budget</td><td>$${Number(project.budget).toLocaleString()} (25% Max Gate: $${coBudgetThreshold.toLocaleString()})</td></tr>
                            <tr><td>Requested Amount</td><td><strong>$${Number(co.estimatedCost).toLocaleString()}</strong> (${escapeHtml(coPctOfBudget)}% of baseline budget)</td></tr>
                            <tr><td>Requester</td><td>${escapeHtml(requesterFullName)}${co.requester.role ? " · " + escapeHtml(co.requester.role.replace(/_/g, " ")) : ""}</td></tr>
                            <tr><td>Approver</td><td>${co.approver ? escapeHtml(`${co.approver.firstName} ${co.approver.lastName}`) : "Pending"}</td></tr>
                            <tr><td>Pipeline Stage</td><td>${escapeHtml(coStageLabels[co.workflowStage] || co.workflowStage)}</td></tr>
                            <tr><td>Status</td><td>${escapeHtml(co.status.replace(/_/g, " "))}</td></tr>
                            <tr><td>Consultant Request Letter</td><td>${co.requestLetterUrl ? escapeHtml(co.requestLetterUrl.split("/").pop() || co.requestLetterUrl) : "<em>Not attached</em>"}</td></tr>
                            ${co.rejectionReason ? `<tr><td>Return / Rejection Note</td><td style="color:#b91c1c">${escapeHtml(co.rejectionReason)}</td></tr>` : ""}
                          </table>
                          <div class="sec"><div class="sec-t">Scope &amp; Justification</div><p style="font-size:12px;line-height:1.6;white-space:pre-wrap">${escapeHtml(co.description)}</p></div>
                          <div class="sec"><div class="sec-t">Workflow Progress</div><div class="wf">
                            ${stageOrder.map((s, i) => `<div class="wf-s" style="background:${i <= stageIdx ? "#d1fae5" : "#f0f0f0"};color:${i <= stageIdx ? "#065f46" : "#666"}">${i + 1}. ${escapeHtml(coStageLabels[s] || s)}</div>`).join("")}
                          </div></div>
                          <div class="sec"><div class="sec-t">Workflow Audit History</div>
                            ${historyRows ? `<table><thead><tr><th>Date/Time</th><th>Actor</th><th>Action</th><th>Transition</th><th>Note</th></tr></thead><tbody>${historyRows}</tbody></table>` : `<p style="font-size:12px;color:#666">No workflow history recorded.</p>`}
                          </div>
                          <div class="sec"><div class="sec-t">Approval Signatures &amp; Electronic Verification</div>
                            <div class="sig">
                              ${buildSigBlock("Construction Engineer", "VERIFIED", ceEntry, requesterFullName)}
                              ${buildSigBlock("Site Engineer", "REVIEWED", seEntry)}
                              ${buildSigBlock("Project Manager", "APPROVED", pmEntry, pmFallback)}
                              ${buildSigBlock("Consultant", "ACCEPTED", consultantEntry)}
                            </div>
                          </div>
                          ${buildPrintFooterHtml(metadata)}
                          </body></html>`);
                        win.document.close();
                        win.focus();
                        win.print();
                      };

                      return (
                        <div key={co.id} className="glass-panel" style={{ padding: "20px", display: "flex", flexDirection: "column", gap: "14px", border: `1px solid ${coSc.color}44` }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px" }}>
                            <div style={{ flex: 1 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px", flexWrap: "wrap" }}>
                                <span style={{ padding: "3px 10px", fontSize: "10px", fontWeight: 800, borderRadius: "var(--radius-full)", backgroundColor: coSc.bg, color: coSc.color, textTransform: "uppercase" }}>
                                  {coStageLabels[co.workflowStage] || co.workflowStage}
                                </span>
                                {co.status === "REJECTED" && (
                                  <span style={{ padding: "3px 10px", fontSize: "10px", fontWeight: 800, borderRadius: "var(--radius-full)", backgroundColor: "rgba(239,68,68,0.15)", color: "var(--error)", textTransform: "uppercase" }}>
                                    REJECTED
                                  </span>
                                )}
                                <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>⏳ {coAwaitingLabels[co.workflowStage] || "Awaiting action"}</span>
                              </div>
                              <h5 style={{ fontWeight: 700, fontSize: "15px" }}>{co.title}</h5>
                              <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "4px", marginBottom: "8px", lineHeight: "1.4" }}>{co.description}</p>
                              <div style={{ display: "flex", gap: "16px", fontSize: "11px", color: "var(--text-muted)", flexWrap: "wrap", alignItems: "center" }}>
                                <span>💰 <strong>{formatCurrency(co.estimatedCost)}</strong> ({coPctOfBudget}% of budget)</span>
                                <span>✍️ {co.requester.firstName} {co.requester.lastName}</span>
                                {co.requestLetterUrl ? (
                                  <span style={{ color: "var(--success)", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                    📎 Letter attached:
                                    <a href={co.requestLetterUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", textDecoration: "underline" }}>Preview</a>
                                    <a href={co.requestLetterUrl} download style={{ color: "var(--success)", textDecoration: "underline" }}>Download</a>
                                    {canManageThisLetter && (
                                      <button
                                        onClick={handleRemoveLetter}
                                        disabled={coUploadingId === co.id}
                                        style={{ background: "none", border: "none", color: "var(--error)", cursor: "pointer", fontSize: "11px", fontWeight: 700 }}
                                        title="Remove letter"
                                      >
                                        ✕
                                      </button>
                                    )}
                                  </span>
                                ) : (
                                  <span style={{ color: "var(--warning)" }}>⚠️ Consultant request letter required</span>
                                )}
                              </div>

                              {(co.lastReturnReason || co.rejectionReason) && (
                                <div style={{ marginTop: "10px", padding: "10px 14px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(245,158,11,0.08)", borderLeft: "4px solid #f59e0b", color: "#f59e0b", fontSize: "12px" }}>
                                  <strong>⚠️ Return/Rejection Reason:</strong> {co.lastReturnReason || co.rejectionReason}
                                </div>
                              )}

                              {/* Consultant Request Letter real file uploader */}
                              {canManageThisLetter && (
                                <div style={{ marginTop: "10px", padding: "10px 12px", background: co.requestLetterUrl ? "rgba(255,255,255,0.02)" : "rgba(245,158,11,0.08)", border: `1px dashed ${co.requestLetterUrl ? "var(--border)" : "var(--warning)"}`, borderRadius: "var(--radius-sm)" }}>
                                  <div style={{ fontSize: "11px", fontWeight: 700, color: co.requestLetterUrl ? "var(--text-secondary)" : "var(--warning)", marginBottom: "6px" }}>
                                    {co.requestLetterUrl ? "Replace consultant request letter (PDF, PNG, JPG, DOC/DOCX, max 10 MB):" : "⚠️ Upload consultant request letter to proceed (PDF, PNG, JPG, DOC/DOCX, max 10 MB):"}
                                  </div>
                                  <input
                                    type="file"
                                    accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                                    disabled={coUploadingId === co.id}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0] || null;
                                      handleUploadLetter(f);
                                      e.target.value = "";
                                    }}
                                    style={{ fontSize: "11px" }}
                                  />
                                  {coUploadingId === co.id && <span style={{ fontSize: "11px", color: "var(--accent)", marginLeft: "8px" }}>Uploading...</span>}
                                </div>
                              )}
                            </div>

                            {/* Strictly role-locked action buttons */}
                            <div style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: "180px", flexShrink: 0 }}>
                              <button onClick={handleCOPrint} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>🖨️ Print / PDF</button>

                              {isCE && co.workflowStage === "INITIATED" && (
                                <button onClick={() => doCOAction("submit_to_se")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "var(--accent)", border: "none" }}>
                                  📤 Submit to Site Engineer
                                </button>
                              )}
                              {isSE && co.workflowStage === "SE_EXECUTION" && (
                                <>
                                  <button onClick={() => doCOAction("se_submit_to_ce")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#3b82f6", border: "none" }}>📤 Submit Back to CE</button>
                                  <button onClick={() => doCOAction("se_return_to_ce")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>↩ Return to CE</button>
                                </>
                              )}
                              {isCE && co.workflowStage === "CE_QC" && (
                                <>
                                  <button onClick={() => doCOAction("ce_approve_to_pm")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#22c55e", border: "none" }}>✅ Verify QC &amp; Send to PM</button>
                                  <button onClick={() => doCOAction("ce_return_to_se")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>↩ Return to SE</button>
                                </>
                              )}
                              {isPM && currentUser.id === project.manager.id && co.workflowStage === "PM_APPROVAL" && (
                                <>
                                  <button onClick={() => doCOAction("pm_approve")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#22c55e", border: "none" }}>✅ Approve → Consultant</button>
                                  <button onClick={() => doCOAction("pm_return")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px" }}>↩ Return to CE</button>
                                  <button onClick={() => doCOAction("pm_reject")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject</button>
                                </>
                              )}
                              {isHeadOffice && co.workflowStage === "CONSULTANT_REVIEW" && co.status === "APPROVED" && (
                                <>
                                  <button onClick={() => doCOAction("consultant_accept")} className="btn btn-primary" style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#14b8a6", border: "none" }}>🎉 Consultant Accept &amp; Close</button>
                                  <button onClick={() => doCOAction("consultant_reject")} className="btn btn-secondary" style={{ fontSize: "11px", padding: "6px 12px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject → PM</button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Audit Log Accordion */}
                          <div style={{ borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
                            <button
                              onClick={() => setExpandedCoHistory({ ...expandedCoHistory, [co.id]: !expandedCoHistory[co.id] })}
                              style={{ background: "none", border: "none", color: "var(--text-secondary)", fontSize: "12px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: "6px" }}
                            >
                              📜 {expandedCoHistory[co.id] ? "▼ Hide Audit Log" : `▶ View Audit Log (${co.history?.length || 0})`}
                            </button>
                            {expandedCoHistory[co.id] && (
                              <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px", padding: "10px 14px", backgroundColor: "rgba(255,255,255,0.01)", borderRadius: "var(--radius-sm)" }}>
                                {(!co.history || co.history.length === 0) ? (
                                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>No transitions logged.</span>
                                ) : (
                                  (co.history || []).map((h, idx) => (
                                    <div key={h.id || idx} style={{ fontSize: "11px", borderBottom: idx < (co.history || []).length - 1 ? "1px dashed var(--border)" : "none", paddingBottom: "6px" }}>
                                      <div style={{ display: "flex", justifyContent: "space-between", color: "var(--text-secondary)" }}>
                                        <strong>{h.actorName} ({h.actorRole.replace(/_/g, " ")})</strong>
                                        <span style={{ color: "var(--text-muted)" }}>{new Date(h.createdAt).toLocaleString()}</span>
                                      </div>
                                      <div style={{ marginTop: "2px" }}>
                                        {h.action === "CREATE" || h.action === "ATTACH_LETTER" || h.action === "REMOVE_LETTER" || h.action === "BUDGET_GATE_DENIED" ? (
                                          <strong style={{ color: h.action === "BUDGET_GATE_DENIED" ? "var(--error)" : "var(--accent)" }}>{coActionLabels[h.action] || h.action}</strong>
                                        ) : h.action === "ADD_COMMENT" ? (
                                          <span style={{ color: "var(--text-secondary)", fontWeight: 600 }}>Comment added at {coStageLabels[h.fromStage] || h.fromStage}</span>
                                        ) : (
                                          <>
                                            <strong>{coActionLabels[h.action] || h.action}:</strong>{" "}
                                            <span style={{ color: "var(--accent)" }}>{coStageLabels[h.fromStage] || h.fromStage}</span> → <span style={{ color: "var(--success)" }}>{coStageLabels[h.toStage] || h.toStage}</span>
                                          </>
                                        )}
                                      </div>
                                      {h.note && <div style={{ color: "var(--text-muted)", fontStyle: "italic", marginTop: "2px" }}>{h.note}</div>}
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>

                          {/* Comments Accordion */}
                          <div style={{ borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
                            <button
                              onClick={() => setExpandedCoComments({ ...expandedCoComments, [co.id]: !expandedCoComments[co.id] })}
                              style={{ background: "none", border: "none", color: "var(--text-secondary)", fontSize: "12px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: "6px" }}
                            >
                              💬 {expandedCoComments[co.id] ? "▼ Hide Comments" : `▶ View Comments (${co.comments?.length || 0})`}
                            </button>
                            {expandedCoComments[co.id] && (
                              <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
                                <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px 14px", backgroundColor: "rgba(255,255,255,0.01)", borderRadius: "var(--radius-sm)" }}>
                                  {(!co.comments || co.comments.length === 0) ? (
                                    <span style={{ fontSize: "12px", color: "var(--text-muted)", textAlign: "center" }}>No comments posted.</span>
                                  ) : (
                                    (co.comments || []).map((c, idx) => (
                                      <div key={c.id || idx} style={{ fontSize: "12px", borderBottom: idx < (co.comments || []).length - 1 ? "1px solid var(--border)" : "none", paddingBottom: "6px" }}>
                                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "2px" }}>
                                          <strong style={{ color: "var(--accent)" }}>{c.authorName} ({c.authorRole.replace(/_/g, " ")})</strong>
                                          <span style={{ color: "var(--text-muted)", fontSize: "10px" }}>{new Date(c.createdAt).toLocaleString()}</span>
                                        </div>
                                        <p style={{ color: "var(--text-secondary)", lineHeight: "1.4" }}>{c.content}</p>
                                      </div>
                                    ))
                                  )}
                                </div>
                                <div style={{ display: "flex", gap: "8px" }}>
                                  <input
                                    type="text"
                                    placeholder="Type a workflow comment/remark..."
                                    value={newCoComments[co.id] || ""}
                                    onChange={e => setNewCoComments({ ...newCoComments, [co.id]: e.target.value })}
                                    style={{ flex: 1, padding: "6px 12px", fontSize: "12px" }}
                                    onKeyDown={e => { if (e.key === "Enter") addCoComment(); }}
                                  />
                                  <button
                                    onClick={addCoComment}
                                    className="btn btn-primary"
                                    style={{ fontSize: "11px", padding: "6px 14px", backgroundColor: "var(--accent)", border: "none" }}
                                  >Send</button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* NOTES */}
            {dailySubTab === "notes" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: "24px", alignItems: "start" }}>
                <div className="glass-panel" style={{ padding: "20px" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "12px" }}>New Note</h4>
                  <form onSubmit={handleCreateNote} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <div><label style={{ display: "block", fontSize: "11px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "4px" }}>Title *</label><input type="text" required placeholder="e.g. Cable inspection update" style={{ width: "100%", padding: "8px" }} value={noteTitle} onChange={e => setNoteTitle(e.target.value)} /></div>
                    <div><label style={{ display: "block", fontSize: "11px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "4px" }}>Content *</label><textarea required rows={5} style={{ width: "100%", padding: "8px", fontFamily: "inherit" }} value={noteContent} onChange={e => setNoteContent(e.target.value)} /></div>
                    <button type="submit" className="btn btn-primary" style={{ backgroundColor: "var(--accent)", border: "none" }} disabled={isLoading}>{isLoading ? "Posting..." : "Post Note"}</button>
                  </form>
                </div>
                <div className="glass-panel" style={{ padding: "24px" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>Project Notes Log (Sandboxed)</h4>
                  {notesLoading ? <div style={{ textAlign: "center", color: "var(--text-secondary)" }}>Loading...</div> : notes.length === 0 ? <p style={{ color: "var(--text-muted)", fontSize: "13px" }}>No notes yet for your system role.</p> : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                      {notes.map(n => (
                        <div key={n.id} style={{ padding: "14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                            <h5 style={{ fontWeight: 700, fontSize: "14px" }}>{n.title}</h5>
                            <span style={{ fontSize: "10px", color: "var(--text-secondary)" }}>{new Date(n.createdAt).toLocaleString()}</span>
                          </div>
                          <p style={{ fontSize: "13px", whiteSpace: "pre-wrap", lineHeight: "1.5" }}>{n.content}</p>
                          <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "8px", textAlign: "right" }}>— {n.author.firstName} {n.author.lastName} · {n.author.role.replace(/_/g, " ")}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* VISITORS */}
            {dailySubTab === "visitors" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                <div>
                  <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Site Visitor Log</h4>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>Record all visitors who access the construction site for safety and compliance.</p>
                </div>
                {isHeadOffice && (
                  <div className="glass-panel" style={{ padding: "24px", border: "1px dashed var(--border)" }}>
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.5px" }}>👥 Log New Visitor</span>
                    <form onSubmit={handleCreateVisitor}>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", marginTop: "16px" }}>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Visitor Name *</label><input type="text" required placeholder="Full name" style={{ width: "100%", padding: "8px 12px" }} value={visitorName} onChange={e => setVisitorName(e.target.value)} /></div>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Organization</label><input type="text" placeholder="Company or agency" style={{ width: "100%", padding: "8px 12px" }} value={visitorOrg} onChange={e => setVisitorOrg(e.target.value)} /></div>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Purpose of Visit *</label><select style={{ width: "100%", padding: "8px 12px" }} value={visitorPurpose} onChange={e => setVisitorPurpose(e.target.value)}><option value="INSPECTION">Inspection</option><option value="CLIENT_REVIEW">Client Review</option><option value="REGULATORY_AUDIT">Regulatory Audit</option><option value="MATERIAL_DELIVERY">Material Delivery</option><option value="SAFETY_WALKTHROUGH">Safety Walkthrough</option><option value="OTHER">Other</option></select></div>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Date &amp; Time *</label><input type="datetime-local" required style={{ width: "100%", padding: "8px 12px" }} value={visitorDatetime} onChange={e => setVisitorDatetime(e.target.value)} /></div>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Badge / ID Number</label><input type="text" placeholder="Visitor ID or badge #" style={{ width: "100%", padding: "8px 12px" }} value={visitorBadge} onChange={e => setVisitorBadge(e.target.value)} /></div>
                        <div><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Escorted By</label><select style={{ width: "100%", padding: "8px 12px" }} value={visitorEscortId} onChange={e => setVisitorEscortId(e.target.value)}><option value="">Select crew member...</option>{project.engineers.map(e => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}</select></div>
                      </div>
                      <div style={{ marginTop: "16px" }}><label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Remarks</label><textarea rows={2} placeholder="Any notes about this visit..." style={{ width: "100%", padding: "8px 12px", fontFamily: "inherit" }} value={visitorRemarks} onChange={e => setVisitorRemarks(e.target.value)} /></div>
                      <button type="submit" className="btn btn-primary" style={{ marginTop: "16px", backgroundColor: "var(--accent)", border: "none" }} disabled={isLoading}>{isLoading ? "Saving..." : "Log Visitor Entry"}</button>
                    </form>
                  </div>
                )}
                
                <div className="glass-panel" style={{ padding: "24px" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>Visitor History</h4>
                  {visitorsLoading ? <div style={{ color: "var(--text-secondary)", fontSize: "13px" }}>Loading...</div> : visitors.length === 0 ? <p style={{ color: "var(--text-muted)", fontSize: "13px" }}>No visitors logged yet for this project.</p> : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      {visitors.map(v => (
                        <div key={v.id} style={{ padding: "14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--bg-base)" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                            <h5 style={{ fontWeight: 700, fontSize: "14px" }}>{v.visitorName} {v.organization && <span style={{ fontWeight: 400, opacity: 0.6 }}>({v.organization})</span>}</h5>
                            <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{new Date(v.visitDatetime).toLocaleString()}</span>
                          </div>
                          <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Purpose: <strong>{v.purpose.replace(/_/g, " ")}</strong></div>
                          {v.remarks && <p style={{ fontSize: "12px", marginTop: "6px", fontStyle: "italic" }}>{v.remarks}</p>}
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "var(--text-muted)", marginTop: "8px", borderTop: "1px solid var(--border)", paddingTop: "6px" }}>
                            <span>Escort: {v.escortedBy ? `${v.escortedBy.firstName} ${v.escortedBy.lastName}` : "None"}</span>
                            <span>Logged By: {v.loggedBy.firstName} {v.loggedBy.lastName}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* INSPECTION */}
            {dailySubTab === "inspection" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                <div>
                  <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Site Inspection Workflow</h4>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
                    4-stage pipeline: Construction Engineer (Request) → Project Manager (Approve) → Consultant (Review) → Office Engineer (Encode Result).
                  </p>
                </div>

                {/* Inspection Request Form — strictly visible ONLY to Construction Engineer */}
                {isCE && (
                  <div className="glass-panel" style={{ padding: "24px", border: "1px dashed var(--border)" }}>
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                      🔍 New Inspection Request (CE Only)
                    </span>
                    <form onSubmit={handleCreateInspection}>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", marginTop: "16px" }}>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Inspection Type *</label>
                          <select style={{ width: "100%", padding: "8px 12px" }} value={inspectionType} onChange={e => setInspectionType(e.target.value)}>
                            <option value="STRUCTURAL_SAFETY">Structural Safety</option>
                            <option value="QUALITY_CONTROL">Quality Control (QC)</option>
                            <option value="ENVIRONMENTAL_COMPLIANCE">Environmental Compliance</option>
                            <option value="FIRE_LIFE_SAFETY">Fire &amp; Life Safety</option>
                            <option value="MATERIAL_ACCEPTANCE">Material Acceptance</option>
                            <option value="FINAL_WALKTHROUGH">Final Walkthrough</option>
                            <option value="OTHER">Other</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Inspector Name *</label>
                          <input type="text" required placeholder="Full name of inspector" style={{ width: "100%", padding: "8px 12px" }} value={inspectorNameField} onChange={e => setInspectorNameField(e.target.value)} />
                        </div>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Inspection Date *</label>
                          <input type="date" required style={{ width: "100%", padding: "8px 12px" }} value={inspectionDate} onChange={e => setInspectionDate(e.target.value)} />
                        </div>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Area / Zone *</label>
                          <input type="text" required placeholder="e.g. Foundation, Block A" style={{ width: "100%", padding: "8px 12px" }} value={inspectionArea} onChange={e => setInspectionArea(e.target.value)} />
                        </div>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Follow-up Due Date</label>
                          <input type="date" style={{ width: "100%", padding: "8px 12px" }} value={inspectionFollowUp} onChange={e => setInspectionFollowUp(e.target.value)} />
                        </div>
                      </div>
                      <div style={{ marginTop: "16px" }}>
                        <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "6px" }}>Request Notes / Scope</label>
                        <textarea rows={3} placeholder="Describe what needs to be inspected..." style={{ width: "100%", padding: "8px 12px", fontFamily: "inherit" }} value={inspectionFindings} onChange={e => setInspectionFindings(e.target.value)} />
                      </div>
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "8px" }}>
                        Initial outcome is automatically set to <strong>PENDING</strong>. Final Passed/Failed result is encoded by the Office Engineer after Consultant review.
                      </div>
                      <button type="submit" className="btn btn-primary" style={{ marginTop: "14px", backgroundColor: "var(--accent)", border: "none" }} disabled={isLoading}>
                        {isLoading ? "Submitting..." : "📤 Submit Inspection Request"}
                      </button>
                    </form>
                  </div>
                )}

                <div className="glass-panel" style={{ padding: "24px" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: 700, marginBottom: "16px" }}>Inspection Requests &amp; Records</h4>
                  {inspectionsLoading ? (
                    <div style={{ color: "var(--text-secondary)", fontSize: "13px" }}>Loading...</div>
                  ) : inspections.length === 0 ? (
                    <p style={{ color: "var(--text-muted)", fontSize: "13px" }}>
                      {isCE
                        ? "No inspection requests created yet. Use the form above to submit a request."
                        : "No inspection requests submitted by the Construction Engineer yet."}
                    </p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                      {inspections.map(ins => {
                        const stage = ins.workflowStage || "REQUESTED";
                        const stageColors: Record<string, { bg: string; color: string; label: string; awaiting: string }> = {
                          REQUESTED: { bg: "#6366f122", color: "#6366f1", label: "Requested (CE)", awaiting: "Awaiting Project Manager approval" },
                          PM_APPROVED: { bg: "#8b5cf622", color: "#8b5cf6", label: "PM Approved", awaiting: "Awaiting Consultant inspection review" },
                          UNDER_INSPECTION: { bg: "#f59e0b22", color: "#f59e0b", label: "Under Inspection", awaiting: "Awaiting Office Engineer to encode result" },
                          COMPLETED: { bg: "#22c55e22", color: "#22c55e", label: "Completed", awaiting: "Inspection Completed" },
                        };
                        const st = stageColors[stage] || stageColors.REQUESTED;
                        const canPMApprove = isPM && currentUser.id === project.manager.id && stage === "REQUESTED";
                        const canConsultantStart = isHeadOffice && stage === "PM_APPROVED";
                        const canOEEncode = isOE && stage === "UNDER_INSPECTION";

                        return (
                          <div key={ins.id} style={{ padding: "16px", border: `1px solid ${st.color}44`, borderRadius: "var(--radius-sm)", background: "var(--bg-base)", display: "flex", flexDirection: "column", gap: "10px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
                                  <span style={{ fontSize: "10px", fontWeight: 800, padding: "2px 10px", borderRadius: "var(--radius-full)", backgroundColor: st.bg, color: st.color, textTransform: "uppercase" }}>
                                    {st.label}
                                  </span>
                                  <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "var(--radius-sm)", backgroundColor: ins.outcome === "PASSED" ? "rgba(34,197,94,0.15)" : ins.outcome === "FAILED" ? "rgba(239,68,68,0.15)" : "rgba(234,179,8,0.15)", color: ins.outcome === "PASSED" ? "var(--success)" : ins.outcome === "FAILED" ? "var(--error)" : "var(--warning)" }}>
                                    {ins.outcome}
                                  </span>
                                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>⏳ {st.awaiting}</span>
                                </div>
                                <h5 style={{ fontWeight: 700, fontSize: "14px" }}>{ins.inspectionType.replace(/_/g, " ")}</h5>
                                <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "4px" }}>
                                  Inspector: <strong>{ins.inspectorName}</strong> | Zone: <strong>{ins.area}</strong> | Date: <strong>{new Date(ins.inspectionDate).toLocaleDateString()}</strong>
                                </div>
                                {ins.findings && <p style={{ fontSize: "12px", marginTop: "6px", color: "var(--text-secondary)", lineHeight: "1.4" }}>{ins.findings}</p>}
                                {ins.followUpDate && <div style={{ fontSize: "11px", color: "var(--warning)", marginTop: "4px" }}>⚠️ Follow-up Due: {new Date(ins.followUpDate).toLocaleDateString()}</div>}
                              </div>

                              <div style={{ display: "flex", flexDirection: "column", gap: "6px", flexShrink: 0 }}>
                                {canPMApprove && (
                                  <button
                                    onClick={() => handleInspectionAction(ins.id, "PM_APPROVE")}
                                    disabled={isLoading}
                                    className="btn btn-primary"
                                    style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#22c55e", border: "none" }}
                                  >
                                    ✅ Approve Inspection
                                  </button>
                                )}
                                {canConsultantStart && (
                                  <button
                                    onClick={() => handleInspectionAction(ins.id, "START_INSPECTION")}
                                    disabled={isLoading}
                                    className="btn btn-primary"
                                    style={{ fontSize: "11px", padding: "6px 12px", backgroundColor: "#f59e0b", border: "none" }}
                                  >
                                    🔍 Start Consultant Review
                                  </button>
                                )}
                              </div>
                            </div>

                            {canOEEncode && (
                              <div style={{ marginTop: "6px", padding: "12px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(16,185,129,0.06)", border: "1px dashed var(--success)", display: "flex", flexDirection: "column", gap: "10px" }}>
                                <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--success)", textTransform: "uppercase" }}>
                                  📝 Encode Final Inspection Result (Office Engineer)
                                </div>
                                <div style={{ display: "grid", gridTemplateColumns: "180px 1fr", gap: "10px", alignItems: "start" }}>
                                  <select
                                    value={encodeOutcomes[ins.id] || "PASSED"}
                                    onChange={e => setEncodeOutcomes({ ...encodeOutcomes, [ins.id]: e.target.value })}
                                    style={{ padding: "8px 10px", fontSize: "12px" }}
                                  >
                                    <option value="PASSED">PASSED</option>
                                    <option value="FAILED">FAILED</option>
                                    <option value="CONDITIONAL">CONDITIONAL</option>
                                  </select>
                                  <input
                                    type="text"
                                    placeholder="Final inspection findings / remarks..."
                                    value={encodeFindings[ins.id] ?? ""}
                                    onChange={e => setEncodeFindings({ ...encodeFindings, [ins.id]: e.target.value })}
                                    style={{ padding: "8px 10px", fontSize: "12px" }}
                                  />
                                </div>
                                <div>
                                  <button
                                    onClick={() =>
                                      handleInspectionAction(ins.id, "ENCODE_RESULT", {
                                        outcome: encodeOutcomes[ins.id] || "PASSED",
                                        findings: encodeFindings[ins.id] ?? "",
                                      })
                                    }
                                    disabled={isLoading}
                                    className="btn btn-primary"
                                    style={{ fontSize: "11px", padding: "6px 14px", backgroundColor: "var(--success)", border: "none" }}
                                  >
                                    Save Final Result &amp; Complete
                                  </button>
                                </div>
                              </div>
                            )}

                            <div style={{ fontSize: "10px", color: "var(--text-muted)", borderTop: "1px solid var(--border)", paddingTop: "6px", textAlign: "right" }}>
                              Requested By: {ins.conductedBy.firstName} {ins.conductedBy.lastName}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* INVENTORY */}
        {!isOE && activeTab === "inventory" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {/* Header */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border)", paddingBottom: "12px" }}>
              <div>
                <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Project Material Inventory</h4>
                <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  Material allocations and current consumption tracking.
                </p>
              </div>
            </div>

            {project.materials.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: "13px" }}>No materials assigned.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                {project.materials.map(m => {
                  const percent = m.allocatedQty > 0 ? (m.consumedQty / m.allocatedQty) * 100 : 0;
                  const remaining = m.allocatedQty - m.consumedQty;
                  
                  // Color codes
                  let statusColor = "var(--success)";
                  if (percent >= 100) {
                    statusColor = "var(--error)";
                  } else if (percent >= 90) {
                    statusColor = "var(--warning)";
                  } else if (percent >= 70) {
                    statusColor = "#f59e0b"; // amber
                  }

                  const isCritical = percent >= 90 && percent < 100;
                  const isExhausted = percent >= 100;

                  return (
                    <div key={m.id} className="glass-panel" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
                      {/* Name & Details row */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontWeight: 600, fontSize: "14px" }}>{m.material.name}</span>
                        <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)" }}>
                          Unit: {m.material.unit}
                        </span>
                      </div>

                      {/* Clean Minimalistic metrics */}
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px", textAlign: "center", background: "rgba(255,255,255,0.02)", borderRadius: "var(--radius-sm)", padding: "10px", border: "1px solid var(--border)" }}>
                        <div>
                          <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Allocated</div>
                          <div style={{ fontSize: "14px", fontWeight: 700, marginTop: "2px" }}>{m.allocatedQty.toLocaleString()}</div>
                        </div>
                        <div>
                          <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Consumed</div>
                          <div style={{ fontSize: "14px", fontWeight: 700, marginTop: "2px", color: percent >= 90 ? "var(--error)" : "inherit" }}>{m.consumedQty.toLocaleString()}</div>
                        </div>
                        <div>
                          <div style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase" }}>Remaining</div>
                          <div style={{ fontSize: "14px", fontWeight: 700, marginTop: "2px", color: remaining <= 0 ? "var(--error)" : "inherit" }}>{Math.max(0, remaining).toLocaleString()}</div>
                        </div>
                      </div>

                      {/* Progress bar */}
                      <div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "var(--text-secondary)", marginBottom: "4px" }}>
                          <span>Consumption Progress</span>
                          <span style={{ fontWeight: 700 }}>{Math.round(percent)}%</span>
                        </div>
                        <div style={{ height: "6px", backgroundColor: "var(--border)", borderRadius: "var(--radius-full)", overflow: "hidden" }}>
                          <div style={{ height: "100%", width: `${Math.min(percent, 100)}%`, backgroundColor: statusColor, transition: "width 0.4s ease" }} />
                        </div>
                      </div>

                      {/* Alert banner */}
                      {(isCritical || isExhausted) && (
                        <div style={{ 
                          padding: "8px 12px", 
                          background: isExhausted ? "rgba(239, 68, 68, 0.08)" : "rgba(234, 179, 8, 0.08)", 
                          borderLeft: `3px solid ${isExhausted ? "var(--error)" : "var(--warning)"}`,
                          borderRadius: "var(--radius-sm)", 
                          fontSize: "12px", 
                          color: isExhausted ? "var(--error)" : "var(--warning)",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px"
                        }}>
                          <span>{isExhausted ? "❌" : "⚠️"}</span>
                          <span>
                            {isExhausted
                              ? `Exhausted: 100% of allocated ${m.material.name} has been consumed.`
                              : `Critical: ${Math.round(percent)}% consumed. Only ${Math.max(0, remaining).toLocaleString()} ${m.material.unit} remaining.`}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {/* Withdrawal Vouchers Section */}
            <div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "20px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <div>
                <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Material Withdrawal Vouchers</h4>
                <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  3-stage release pipeline: Site Engineer (Request) → Construction Engineer (Validate) → Project Manager (Authorize Release).
                </p>
              </div>

              {isSE && project.materials.length > 0 && (
                <form onSubmit={handleCreateVoucher} className="glass-panel" style={{ padding: "18px", border: "1px dashed var(--border)", display: "flex", flexDirection: "column", gap: "12px" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>📤 Submit Withdrawal Voucher (Site Engineer)</span>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "12px" }}>
                    <select required value={voucherMaterialId} onChange={(e) => setVoucherMaterialId(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }}>
                      <option value="">Select allocated material...</option>
                      {project.materials.map((m) => (
                        <option key={m.material.id} value={m.material.id}>
                          {m.material.name} (Rem: {Math.max(0, m.allocatedQty - m.consumedQty)} {m.material.unit})
                        </option>
                      ))}
                    </select>
                    <input type="number" step="any" min="0.01" required placeholder="Quantity" value={voucherQty} onChange={(e) => setVoucherQty(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                    <input type="text" placeholder="Purpose / work zone" value={voucherPurpose} onChange={(e) => setVoucherPurpose(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                  </div>
                  <div>
                    <button type="submit" disabled={isLoading} className="btn btn-primary" style={{ backgroundColor: "var(--accent)", border: "none", fontSize: "12px", padding: "7px 14px" }}>
                      {isLoading ? "Submitting..." : "Submit Voucher"}
                    </button>
                  </div>
                </form>
              )}

              <div className="glass-panel" style={{ padding: "18px" }}>
                {vouchersLoading ? (
                  <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Loading vouchers...</p>
                ) : vouchers.length === 0 ? (
                  <p style={{ fontSize: "12px", color: "var(--text-muted)" }}>No withdrawal vouchers submitted for this project yet.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {vouchers.map((v) => {
                      const vColor =
                        v.status === "APPROVED" ? "var(--success)" :
                        v.status === "REJECTED" ? "var(--error)" :
                        v.status === "PENDING_PM" ? "#8b5cf6" : "#f59e0b";
                      return (
                        <div key={v.id} style={{ padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                              <strong style={{ fontSize: "13px" }}>{v.material.name} — {v.quantity} {v.material.unit}</strong>
                              <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "var(--radius-full)", background: `${vColor}22`, color: vColor }}>
                                {v.status.replace(/_/g, " ")}
                              </span>
                            </div>
                            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                              Requested by {v.requestedBy.firstName} {v.requestedBy.lastName}{v.purpose ? ` · ${v.purpose}` : ""}
                            </div>
                            {v.ceNotes && <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>CE Notes: {v.ceNotes}</div>}
                            {v.pmNotes && <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>PM Notes: {v.pmNotes}</div>}
                          </div>
                          <div style={{ display: "flex", gap: "6px" }}>
                            {isCE && v.status === "PENDING_CE" && (
                              <>
                                <button onClick={() => handleVoucherAction(v.id, "CE_APPROVE")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#22c55e", border: "none" }}>✅ Validate</button>
                                <button onClick={() => handleVoucherAction(v.id, "CE_REJECT")} disabled={isLoading} className="btn btn-secondary" style={{ fontSize: "11px", padding: "5px 10px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject</button>
                              </>
                            )}
                            {isPM && currentUser.id === project.manager.id && v.status === "PENDING_PM" && (
                              <>
                                <button onClick={() => handleVoucherAction(v.id, "PM_APPROVE")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#22c55e", border: "none" }}>✅ Authorize Release</button>
                                <button onClick={() => handleVoucherAction(v.id, "PM_REJECT")} disabled={isLoading} className="btn btn-secondary" style={{ fontSize: "11px", padding: "5px 10px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject</button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Small-Item Procurement Section */}
            <div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "20px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <div>
                <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Small-Item Procurement Requests</h4>
                <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  Pipeline: Site Engineer (Request) → Construction Engineer (Vet) → Project Manager (Approve) → Supply &amp; Logistics / Purchaser (Order &amp; Deliver).
                </p>
              </div>

              {isSE && (
                <form onSubmit={handleCreateProcurement} className="glass-panel" style={{ padding: "18px", border: "1px dashed var(--border)", display: "flex", flexDirection: "column", gap: "12px" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>🛒 New Small-Item Request (Site Engineer)</span>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
                    <input type="text" required placeholder="Item name (e.g. Welding rods)" value={procItemName} onChange={(e) => setProcItemName(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                    <input type="number" step="any" min="0.01" required placeholder="Quantity" value={procQty} onChange={(e) => setProcQty(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                    <input type="text" required placeholder="Unit (pcs, boxes, kg)" value={procUnit} onChange={(e) => setProcUnit(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                    <input type="number" step="any" min="0" placeholder="Est. Cost ($) optional" value={procCost} onChange={(e) => setProcCost(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                  </div>
                  <input type="text" placeholder="Justification / urgent need" value={procJustification} onChange={(e) => setProcJustification(e.target.value)} style={{ padding: "8px 10px", fontSize: "12px" }} />
                  <div>
                    <button type="submit" disabled={isLoading} className="btn btn-primary" style={{ backgroundColor: "var(--accent)", border: "none", fontSize: "12px", padding: "7px 14px" }}>
                      {isLoading ? "Submitting..." : "Submit Procurement Request"}
                    </button>
                  </div>
                </form>
              )}

              <div className="glass-panel" style={{ padding: "18px" }}>
                {procurementsLoading ? (
                  <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Loading procurement requests...</p>
                ) : procurements.length === 0 ? (
                  <p style={{ fontSize: "12px", color: "var(--text-muted)" }}>No small-item procurement requests yet.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {procurements.map((pr) => {
                      const pColor =
                        pr.status === "DELIVERED" ? "var(--success)" :
                        pr.status === "REJECTED" ? "var(--error)" :
                        pr.status === "ORDERED" ? "#14b8a6" :
                        pr.status === "APPROVED" ? "#3b82f6" :
                        pr.status === "PENDING_PM" ? "#8b5cf6" : "#f59e0b";
                      return (
                        <div key={pr.id} style={{ padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                              <strong style={{ fontSize: "13px" }}>{pr.itemName} — {pr.quantity} {pr.unit}</strong>
                              <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "var(--radius-full)", background: `${pColor}22`, color: pColor }}>
                                {pr.status.replace(/_/g, " ")}
                              </span>
                            </div>
                            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                              Requested by {pr.requestedBy.firstName} {pr.requestedBy.lastName}
                              {pr.estimatedCost !== null ? ` · Est. $${pr.estimatedCost.toLocaleString()}` : ""}
                              {pr.orderRef ? ` · PO: ${pr.orderRef}` : ""}
                            </div>
                            {pr.justification && <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>{pr.justification}</div>}
                            {pr.ceNotes && <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>CE Notes: {pr.ceNotes}</div>}
                            {pr.pmNotes && <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>PM Notes: {pr.pmNotes}</div>}
                          </div>
                          <div style={{ display: "flex", gap: "6px" }}>
                            {isCE && pr.status === "PENDING_CE" && (
                              <>
                                <button onClick={() => handleProcurementAction(pr.id, "CE_VET")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#22c55e", border: "none" }}>✅ Vet &amp; Forward</button>
                                <button onClick={() => handleProcurementAction(pr.id, "CE_REJECT")} disabled={isLoading} className="btn btn-secondary" style={{ fontSize: "11px", padding: "5px 10px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject</button>
                              </>
                            )}
                            {isPM && currentUser.id === project.manager.id && pr.status === "PENDING_PM" && (
                              <>
                                <button onClick={() => handleProcurementAction(pr.id, "PM_APPROVE")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#22c55e", border: "none" }}>✅ Approve</button>
                                <button onClick={() => handleProcurementAction(pr.id, "PM_REJECT")} disabled={isLoading} className="btn btn-secondary" style={{ fontSize: "11px", padding: "5px 10px", borderColor: "var(--error)", color: "var(--error)" }}>✖ Reject</button>
                              </>
                            )}
                            {isHeadOffice && pr.status === "APPROVED" && (
                              <button onClick={() => handleProcurementAction(pr.id, "MARK_ORDERED")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#14b8a6", border: "none" }}>🛒 Mark Ordered</button>
                            )}
                            {isHeadOffice && pr.status === "ORDERED" && (
                              <button onClick={() => handleProcurementAction(pr.id, "MARK_DELIVERED")} disabled={isLoading} className="btn btn-primary" style={{ fontSize: "11px", padding: "5px 10px", backgroundColor: "#22c55e", border: "none" }}>📦 Confirm Delivery</button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}


        {/* REPORTS */}
        {activeTab === "reports" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
            {isOE ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "16px", alignItems: "flex-start" }}>
                <p style={{ color: "var(--text-muted)", fontSize: "13px" }}>Office Engineers do not have compilation or read access to high-level Weekly &amp; Monthly Reports.</p>
                <button
                  onClick={() => {
                    setActiveTab("daily-logs");
                    setDailySubTab("qc-log");
                  }}
                  className="btn btn-primary"
                  style={{ backgroundColor: "var(--accent)", border: "none" }}
                >
                  📝 Log Daily Report
                </button>
              </div>
            ) : (
              <>
                <div>
                  <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Weekly &amp; Monthly Compiled Reports</h4>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>Project Managers compile and annotate weekly and monthly summary reports from daily logs.</p>
                </div>
                <SummaryDashboard initialSummaries={initialSummaries.filter(s => s.project.id === project.id)} projects={[project as any]} currentUser={{ role: currentUser.role }} />
              </>
            )}
          </div>
        )}

        {/* DOCUMENTS — unified with category tabs */}
        {activeTab === "documents" && (
          <section className="glass-panel" style={{ padding: "24px" }}>
            <ProjectDocuments projectId={project.id} initialDocuments={project.documents} canUpload={!isOE} userRole={currentUser.role} />
          </section>
        )}

        {/* SCHEDULE */}
        {activeTab === "schedule" && (
          <section className="glass-panel" style={{ padding: "24px" }}>
            <div style={{ marginBottom: "20px" }}>
              <h4 style={{ fontSize: "16px", fontWeight: 700 }}>Master Project Schedule</h4>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
                Upload an Excel (.xlsx) schedule file. It will be parsed into WBS, Resource, and Budget segments.
                You can re-upload at any time to update the schedule.
              </p>
            </div>
            <ScheduleUploader projectId={project.id} initialSchedule={initialSchedule} />
          </section>
        )}

      </div>

{/* Task Creation Modal */}
      {isTaskModalOpen && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "24px" }}>
          <div className="glass-panel" style={{ width: "100%", maxWidth: "480px", padding: "32px", margin: "auto", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h4 style={{ fontSize: "18px", fontWeight: 700 }}>{editingTaskId ? "Edit Work Order" : "Add Task / Work Order"}</h4>
              <button style={{ background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "var(--text-secondary)" }} onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); setTaskFormError(""); }}>&times;</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Task Title *</label>
                <input type="text" placeholder="Anchor bolt inspections..." style={{ width: "100%", padding: "8px" }} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Description</label>
                <textarea placeholder="Describe work scope..." rows={3} style={{ width: "100%", padding: "8px", fontFamily: "inherit" }} value={taskDesc} onChange={(e) => setTaskDesc(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Due Date *</label>
                <input type="date" style={{ width: "100%", padding: "8px" }} value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Site Engineer (Optional — auto-assigned on submit)</label>
                <select style={{ width: "100%", padding: "8px" }} value={taskAssigneeId} onChange={(e) => setTaskAssigneeId(e.target.value)}>
                  <option value="">Auto-assign project Site Engineer on submit</option>
                  {project.engineers.filter((eng) => eng.role === "SITE_ENGINEER").map((eng) => (
                    <option key={eng.id} value={eng.id}>{eng.firstName} {eng.lastName}</option>
                  ))}
                </select>
              </div>
              {taskFormError && (
                <div style={{ padding: "10px 14px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(239,68,68,0.1)", border: "1px solid var(--error)", color: "var(--error)", fontSize: "13px", fontWeight: 600 }}>
                  ⚠ {taskFormError}
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "10px" }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); setTaskFormError(""); }}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ backgroundColor: "var(--accent)", border: "none" }}
                  disabled={isLoading}
                  onClick={handleSaveTask}
                >{isLoading ? "Saving..." : editingTaskId ? "Save Changes" : "Save Work Order"}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Change Order Creation Modal */}
      {isCOModalOpen && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "24px" }}>
          <div className="glass-panel" style={{ width: "100%", maxWidth: "520px", padding: "32px", margin: "auto", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h4 style={{ fontSize: "18px", fontWeight: 700 }}>Request Change Order</h4>
              <button style={{ background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "var(--text-secondary)" }} onClick={() => { setIsCOModalOpen(false); setCoFormError(""); setCoLetterFile(null); }}>&times;</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Change Title *</label>
                <input type="text" placeholder="Extra concrete layer for pier..." style={{ width: "100%", padding: "8px" }} value={coTitle} onChange={(e) => setCoTitle(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Description *</label>
                <textarea placeholder="Detailed reason for deviation..." rows={3} style={{ width: "100%", padding: "8px", fontFamily: "inherit" }} value={coDesc} onChange={(e) => setCoDesc(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Estimated Cost ($) *</label>
                <input type="number" min="0.01" step="0.01" placeholder="4500" style={{ width: "100%", padding: "8px" }} value={coCost} onChange={(e) => setCoCost(e.target.value)} />
                {project.budget > 0 && (
                  <div style={{ marginTop: "6px", fontSize: "11px", color: coDraftExceedsGate ? "var(--error)" : "var(--text-muted)", fontWeight: coDraftExceedsGate ? 700 : 400 }}>
                    {coDraftExceedsGate
                      ? `⛔ Exceeds 25% budget gate: $${coProjectedTotal.toLocaleString()} (${coProjectedPct}%) > $${coBudgetThreshold.toLocaleString()} max`
                      : `25% Budget Gate: ${coProjectedPct}% used ($${coProjectedTotal.toLocaleString()} / $${coBudgetThreshold.toLocaleString()} max · Remaining: $${coRemainingHeadroom.toLocaleString()})`}
                  </div>
                )}
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Consultant Request Letter (PDF, PNG, JPG, DOC/DOCX, max 10 MB)</label>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                  onChange={(e) => setCoLetterFile(e.target.files?.[0] || null)}
                  style={{ width: "100%", fontSize: "12px" }}
                />
                <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>Required before the Change Order can be submitted to Site Engineer.</span>
              </div>
              {coFormError && (
                <div style={{ padding: "10px 14px", borderRadius: "var(--radius-sm)", backgroundColor: "rgba(239,68,68,0.1)", border: "1px solid var(--error)", color: "var(--error)", fontSize: "13px", fontWeight: 600 }}>
                  ⚠ {coFormError}
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "10px" }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setIsCOModalOpen(false); setCoFormError(""); setCoLetterFile(null); }}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ backgroundColor: "var(--accent)", border: "none" }}
                  disabled={isLoading || coDraftExceedsGate}
                  onClick={handleCreateChangeOrder}
                >{isLoading ? "Submitting..." : "Submit Request"}</button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
