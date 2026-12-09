import { apiClient, SLOW_REQUEST_TIMEOUT_MS } from '@/lib/api/client';
import type {
  DocumentChanges,
  DocumentList,
  DocumentSummary,
  IngestionResult,
  ManagedDocument,
  SectionDetail,
  SectionOutline,
  UploadFields,
  VersionHistoryEntry,
} from './types';

export async function listDocuments(
  params: { page: number; limit: number; category?: string },
  signal?: AbortSignal,
): Promise<DocumentList> {
  const response = await apiClient.get<DocumentList>('/documents', {
    params: { page: params.page, limit: params.limit, category: params.category || undefined },
    signal,
  });
  return response.data;
}

export async function getDocument(id: string, signal?: AbortSignal): Promise<DocumentSummary> {
  const response = await apiClient.get<{ document: DocumentSummary }>(`/documents/${id}`, {
    signal,
  });
  return response.data.document;
}

export async function getSections(id: string, signal?: AbortSignal): Promise<SectionOutline[]> {
  const response = await apiClient.get<{ sections: SectionOutline[] }>(
    `/documents/${id}/sections`,
    { signal },
  );
  return response.data.sections;
}

export async function getSection(
  documentId: string,
  sectionId: string,
  signal?: AbortSignal,
): Promise<SectionDetail> {
  const response = await apiClient.get<{ section: SectionDetail }>(
    `/documents/${documentId}/sections/${sectionId}`,
    { signal },
  );
  return response.data.section;
}

// --- Management (admins of the owner team; the server enforces this) ---------------------

export async function getManagedDocument(
  id: string,
  signal?: AbortSignal,
): Promise<ManagedDocument> {
  const response = await apiClient.get<{ document: ManagedDocument }>(`/admin/documents/${id}`, {
    signal,
  });
  return response.data.document;
}

export async function listVersions(
  id: string,
  signal?: AbortSignal,
): Promise<VersionHistoryEntry[]> {
  const response = await apiClient.get<{ versions: VersionHistoryEntry[] }>(
    `/admin/documents/${id}/versions`,
    { signal },
  );
  return response.data.versions;
}

function toFormData(fields: UploadFields): FormData {
  const form = new FormData();
  form.append('file', fields.file);
  if (fields.title) form.append('title', fields.title);
  if (fields.category) form.append('category', fields.category);
  if (fields.visibility) form.append('visibility', fields.visibility);
  if (fields.sharedWith && fields.sharedWith.length > 0) {
    form.append('sharedWith', fields.sharedWith.join(','));
  }
  if (fields.effectiveDate) form.append('effectiveDate', fields.effectiveDate);
  if (fields.changeNote) form.append('changeNote', fields.changeNote);
  return form;
}

/** Uploads a new document. The owner team is the caller's team (decided by the server). */
export async function uploadDocument(fields: UploadFields): Promise<IngestionResult> {
  const response = await apiClient.post<IngestionResult>('/documents', toFormData(fields), {
    timeout: SLOW_REQUEST_TIMEOUT_MS,
  });
  return response.data;
}

export async function uploadVersion(
  id: string,
  fields: Pick<UploadFields, 'file' | 'effectiveDate' | 'changeNote'>,
): Promise<IngestionResult> {
  const response = await apiClient.post<IngestionResult>(
    `/admin/documents/${id}/versions`,
    toFormData(fields),
    { timeout: SLOW_REQUEST_TIMEOUT_MS },
  );
  return response.data;
}

export async function updateDocument(
  id: string,
  changes: DocumentChanges,
): Promise<ManagedDocument> {
  const response = await apiClient.patch<{ document: ManagedDocument }>(
    `/admin/documents/${id}`,
    changes,
  );
  return response.data.document;
}

export async function deleteDocument(id: string): Promise<void> {
  await apiClient.delete(`/admin/documents/${id}`);
}
