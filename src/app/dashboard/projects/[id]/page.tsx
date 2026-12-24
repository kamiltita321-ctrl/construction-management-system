import { requireAuth, hasGlobalProjectAccess } from "@/lib/auth-server";
import { prisma } from "@/lib/db";
import { Role } from "@prisma/client";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import ProjectWorkspace from "./ProjectWorkspace";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireAuth();
  const { role, userId } = session;
  const { id } = await params;

  // 1. Fetch project details
  const project: any = await prisma.project.findUnique({
    where: { id },
    include: {
      manager: {
        select: { id: true, firstName: true, lastName: true, email: true, role: true },
      },
      engineers: {
        select: { id: true, firstName: true, lastName: true, email: true, role: true },
      },
      milestones: {
        orderBy: { dueDate: "asc" },
      },
      tasks: {
        include: {
          assignee: { select: { firstName: true, lastName: true } },
          creator: { select: { firstName: true, lastName: true, role: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { dueDate: "asc" }
      },
      changeOrders: {
        include: {
          requester: { select: { firstName: true, lastName: true, role: true } },
          approver: { select: { firstName: true, lastName: true } },
          history: { orderBy: { createdAt: "desc" } },
          comments: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { createdAt: "desc" }
      },
      materials: {
        include: {
          material: true,
        },
      },
      documents: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project) {
    notFound();
  }

  // 2. Strict project isolation: ONLY GM, DGM, VP bypass explicit DB project assignment
  const isExecutive = hasGlobalProjectAccess(role);
  const isAssignedPM = role === Role.PROJECT_MANAGER && project.managerId === userId;
  const isAssignedField = project.engineers.some((e: any) => e.id === userId);

  if (!isExecutive && !isAssignedPM && !isAssignedField) {
    redirect("/forbidden");
  }

  // 3. Fetch reports & summaries scoped to project
  const reports = await prisma.dailyReport.findMany({
    where: { projectId: id },
    include: {
      project: { select: { id: true, name: true, code: true } },
      submitter: { select: { firstName: true, lastName: true } },
      materialUsage: true,
      photos: true
    },
    orderBy: { reportDate: "desc" }
  });

  const summaries = await prisma.summaryReport.findMany({
    where: { projectId: id },
    include: {
      project: { select: { id: true, name: true, code: true } },
      compiler: { select: { firstName: true, lastName: true } }
    },
    orderBy: { createdAt: "desc" }
  });

  const latestLagReport = await prisma.dailyReport.findFirst({
    where: {
      projectId: id,
      lagReason: { not: null }
    },
    orderBy: { reportDate: "desc" },
    select: { lagReason: true, reportDate: true }
  });

  const latestLagReason = latestLagReport ? {
    text: latestLagReport.lagReason!,
    reportDate: latestLagReport.reportDate.toISOString().split("T")[0]
  } : null;

  const masterSchedule = await prisma.masterSchedule.findUnique({
    where: { projectId: id },
  });

  const serializedSchedule = masterSchedule ? {
    fileName: masterSchedule.fileName,
    parsedWbs: masterSchedule.parsedWbs,
    parsedResources: masterSchedule.parsedResources,
    parsedBudget: masterSchedule.parsedBudget,
    uploadedBy: masterSchedule.uploadedBy,
    updatedAt: masterSchedule.updatedAt.toISOString(),
  } : null;

  // Serialize objects for client hydration
  const serializedProject = {
    id: project.id,
    name: project.name,
    code: project.code,
    description: project.description,
    location: project.location,
    startDate: project.startDate.toISOString().split("T")[0],
    endDate: project.endDate ? project.endDate.toISOString().split("T")[0] : null,
    status: project.status,
    budget: project.budget,
    revisedBudget: (project as any).revisedBudget ?? null,
    category: (project as any).category || "BUILDING",
    lagReason: (project as any).lagReason || null,
    manager: project.manager,
    engineers: project.engineers,
    milestones: project.milestones.map((m: any) => ({
      id: m.id,
      title: m.title,
      description: m.description,
      dueDate: m.dueDate.toISOString().split("T")[0],
      isCompleted: m.isCompleted,
    })),
    materials: project.materials,
    documents: project.documents
      .filter((d: any) => {
        const level = d.confidentialityLevel ?? 3;
        if (isExecutive) return true;
        if (role === Role.PROJECT_MANAGER) return level >= 2;
        return level >= 3;
      })
      .map((d: any) => ({
        id: d.id,
        title: d.title,
        fileUrl: d.fileUrl,
        fileType: d.fileType,
        fileSize: d.fileSize,
        uploadedBy: d.uploadedBy,
        confidentialityLevel: d.confidentialityLevel ?? 3,
        referenceNumber: d.referenceNumber ?? null,
        documentDate: d.documentDate ? d.documentDate.toISOString().split("T")[0] : null,
        createdAt: d.createdAt.toISOString(),
      })),
  };

  const serializedTasks = project.tasks.map((t: any) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    dueDate: t.dueDate.toISOString().split("T")[0],
    status: t.status,
    type: t.type,
    progress: t.progress,
    workflowStage: (t as any).workflowStage || "INITIATED",
    projectId: t.projectId,
    creatorId: t.creatorId,
    assigneeId: t.assigneeId,
    assignee: t.assignee,
    creator: (t as any).creator || null,
    history: t.history.map((h: any) => ({
      id: h.id,
      fromStage: h.fromStage,
      toStage: h.toStage,
      action: h.action,
      actorName: h.actorName,
      actorRole: h.actorRole,
      note: h.note,
      createdAt: h.createdAt.toISOString()
    })),
    comments: t.comments.map((c: any) => ({
      id: c.id,
      authorName: c.authorName,
      authorRole: c.authorRole,
      content: c.content,
      createdAt: c.createdAt.toISOString()
    })),
    lastReturnReason: t.lastReturnReason,
  }));

  const serializedCOs = project.changeOrders.map((co: any) => ({
    id: co.id,
    title: co.title,
    description: co.description,
    estimatedCost: co.estimatedCost,
    status: co.status,
    workflowStage: (co as any).workflowStage || "INITIATED",
    rejectionReason: co.rejectionReason,
    lastReturnReason: co.lastReturnReason || null,
    requestLetterUrl: (co as any).requestLetterUrl || null,
    projectId: co.projectId,
    requesterId: co.requesterId,
    requester: co.requester,
    approver: co.approver,
    history: (co.history || []).map((h: any) => ({
      id: h.id,
      fromStage: h.fromStage,
      toStage: h.toStage,
      action: h.action,
      actorName: h.actorName,
      actorRole: h.actorRole,
      note: h.note,
      createdAt: h.createdAt.toISOString(),
    })),
    comments: (co.comments || []).map((c: any) => ({
      id: c.id,
      authorName: c.authorName,
      authorRole: c.authorRole,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
    })),
  }));

  const serializedReports = reports.map((r: any) => ({
    id: r.id,
    reportDate: r.reportDate.toISOString().split("T")[0],
    workCompleted: r.workCompleted,
    issuesFaced: r.issuesFaced,
    weather: r.weather,
    dailyCost: r.dailyCost ?? null,
    dailyProfit: r.dailyProfit ?? null,
    isApproved: r.isApproved,
    approvedBy: r.approvedBy,
    project: r.project,
    submitterId: r.submitterId,
    submitter: r.submitter,
    lastEditedBy: r.lastEditedBy,
    lastEditedRole: r.lastEditedRole,
    lastEditedAt: r.lastEditedAt ? r.lastEditedAt.toISOString() : null,
    materialUsage: r.materialUsage.map((u: any) => ({
      id: u.id,
      materialName: u.materialName,
      quantityUsed: u.quantityUsed
    })),
    photos: r.photos.map((p: any) => ({
      id: p.id,
      fileUrl: p.fileUrl,
      caption: p.caption
    }))
  }));

  const serializedSummaries = summaries.map((s: any) => ({
    id: s.id,
    title: s.title,
    reportType: s.reportType,
    startDate: s.startDate.toISOString().split("T")[0],
    endDate: s.endDate.toISOString().split("T")[0],
    commentary: s.commentary,
    project: s.project,
    compiler: s.compiler
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Breadcrumbs / Header Banner */}
      <div>
        <div style={{ display: "flex", gap: "8px", fontSize: "13px", color: "var(--text-muted)", marginBottom: "8px" }}>
          <Link href="/dashboard/projects" style={{ color: "var(--text-muted)" }}>
            Projects
          </Link>
          <span>/</span>
          <span style={{ color: "var(--text-secondary)" }}>{project.code}</span>
        </div>
        <h2 style={{ fontSize: "28px", fontWeight: 800, letterSpacing: "-0.5px" }}>{project.name}</h2>
      </div>

      <ProjectWorkspace
        project={serializedProject as any}
        initialTasks={serializedTasks}
        initialChangeOrders={serializedCOs}
        initialReports={serializedReports}
        initialSummaries={serializedSummaries}
        latestLagReason={latestLagReason}
        initialSchedule={serializedSchedule}
        currentUser={{
          id: userId,
          role,
          firstName: session.firstName,
          lastName: session.lastName,
          email: session.email
        }}
      />
    </div>
  );
}
