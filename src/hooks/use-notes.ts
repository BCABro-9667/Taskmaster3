'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getNotes as getNotesFromDb, createNote as createNoteInDb, updateNote as updateNoteInDb, deleteNote as deleteNoteInDb } from '@/lib/notes';
import { getCache, getCacheTimestamp, setCache } from '@/lib/cache-utils';
import {
  createOptimisticId,
  isOptimisticId,
  mergeBackgroundWithPending,
  prependOptimisticItem,
  reconcileOptimisticItem,
  removeOptimisticItem,
} from '@/lib/workspace-helpers';
import type { Note } from '@/types';

// --- Query Keys ---
const noteKeys = {
  all: (userId: string) => ['notes', userId] as const,
  list: (userId: string) => [...noteKeys.all(userId), 'list'] as const,
};

// --- Custom Hooks ---

export function useNotes(userId: string | null | undefined) {
  const queryKey = noteKeys.list(userId!);
  const queryClient = useQueryClient();
  const cacheKey = `notes_${userId}`;

  const queryFn = async () => {
    const data = await getNotesFromDb(userId!);
    const currentCached = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? undefined;
    const merged = mergeBackgroundWithPending(data, currentCached);
    setCache(cacheKey, merged);
    return merged;
  };

  return useQuery({
    queryKey,
    queryFn,
    enabled: !!userId,
    initialData: () => (userId ? getCache<Note[]>(cacheKey) ?? undefined : undefined),
    initialDataUpdatedAt: () => (userId ? getCacheTimestamp(cacheKey) : undefined),
    staleTime: 1000 * 60 * 5, // 5 minutes
    gcTime: 1000 * 60 * 60 * 24, // 24 hours
  });
}

type CreateNotePayload = Parameters<typeof createNoteInDb>[1];

export function useCreateNote(userId: string | null | undefined) {
  const queryClient = useQueryClient();
  const queryKey = noteKeys.list(userId!);
  const cacheKey = `notes_${userId}`;

  return useMutation({
    mutationFn: (newNoteData: CreateNotePayload) => {
      if (!userId) throw new Error("User not authenticated");
      return createNoteInDb(userId, newNoteData);
    },
    onMutate: (newNoteData) => {
      void queryClient.cancelQueries({ queryKey });
      const previousNotes = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? [];
      const tempId = createOptimisticId('note');
      const nowIso = new Date().toISOString();

      const optimisticNote: Note = {
        id: tempId,
        title: newNoteData.title,
        description: newNoteData.description || '',
        isLocked: false,
        createdBy: userId || '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const nextNotes = prependOptimisticItem(previousNotes, optimisticNote);
      queryClient.setQueryData<Note[]>(queryKey, nextNotes);
      if (userId) setCache(cacheKey, nextNotes);

      return { tempId };
    },
    onError: (_err, _newNote, context) => {
      if (!context?.tempId) return;
      const updated = removeOptimisticItem(queryClient.getQueryData<Note[]>(queryKey), context.tempId);
      queryClient.setQueryData<Note[]>(queryKey, updated);
      if (userId) setCache(cacheKey, updated);
    },
    onSuccess: (newNote, _vars, context) => {
      const current = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? [];
      const updated = context?.tempId
        ? reconcileOptimisticItem(current, context.tempId, newNote)
        : prependOptimisticItem(current, newNote);
      queryClient.setQueryData<Note[]>(queryKey, updated);
      if (userId) setCache(cacheKey, updated);
    },
  });
}

type UpdateNotePayload = { id: string; updates: Parameters<typeof updateNoteInDb>[2] };

export function useUpdateNote(userId: string | null | undefined) {
  const queryClient = useQueryClient();
  const queryKey = noteKeys.list(userId!);
  const cacheKey = `notes_${userId}`;

  return useMutation({
    mutationFn: async ({ id, updates }: UpdateNotePayload) => {
      if (!userId) throw new Error("User not authenticated");
      if (isOptimisticId(id)) return null;
      return updateNoteInDb(userId, id, updates);
    },
    onMutate: ({ id, updates }) => {
      void queryClient.cancelQueries({ queryKey });
      const previousNotes = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? [];
      const nextNotes = previousNotes.map((note) =>
        note.id === id ? { ...note, ...updates, updatedAt: new Date().toISOString() } : note
      );
      queryClient.setQueryData<Note[]>(queryKey, nextNotes);
      if (userId) setCache(cacheKey, nextNotes);
      return { previousNotes };
    },
    onError: (_err, _variables, context) => {
      if (context?.previousNotes) {
        queryClient.setQueryData(queryKey, context.previousNotes);
        if (userId) setCache(cacheKey, context.previousNotes);
      }
    },
    onSuccess: (updatedNote) => {
      if (!updatedNote) return;
      const current = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? [];
      const updatedNotes = current.map((note) => (note.id === updatedNote.id ? updatedNote : note));
      queryClient.setQueryData<Note[]>(queryKey, updatedNotes);
      if (userId) setCache(cacheKey, updatedNotes);
    },
  });
}

export function useDeleteNote(userId: string | null | undefined) {
  const queryClient = useQueryClient();
  const queryKey = noteKeys.list(userId!);
  const cacheKey = `notes_${userId}`;

  return useMutation({
    mutationFn: async (noteId: string) => {
      if (!userId) throw new Error("User not authenticated");
      if (isOptimisticId(noteId)) return true;
      return deleteNoteInDb(userId, noteId);
    },
    onMutate: (noteId) => {
      void queryClient.cancelQueries({ queryKey });
      const previousNotes = queryClient.getQueryData<Note[]>(queryKey) ?? getCache<Note[]>(cacheKey) ?? [];
      const nextNotes = previousNotes.filter((note) => note.id !== noteId);
      queryClient.setQueryData<Note[]>(queryKey, nextNotes);
      if (userId) setCache(cacheKey, nextNotes);
      return { previousNotes };
    },
    onError: (_err, _noteId, context) => {
      if (context?.previousNotes) {
        queryClient.setQueryData(queryKey, context.previousNotes);
        if (userId) setCache(cacheKey, context.previousNotes);
      }
    },
  });
}