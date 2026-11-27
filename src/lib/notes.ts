'use server';

import type { Note } from '@/types';
import dbConnect from './db';
import NoteModel from '@/models/Note';
import mongoose from 'mongoose';
import { getMockStore, generateObjectId } from './mock-store';

function processLeanNote(note: any): Note {
  const plainNote = {
    ...note,
    id: note._id.toString(),
    createdAt: note.createdAt instanceof Date ? note.createdAt.toISOString() : note.createdAt,
    updatedAt: note.updatedAt instanceof Date ? note.updatedAt.toISOString() : note.updatedAt,
    createdBy: note.createdBy.toString(),
  };
  delete plainNote._id;
  delete plainNote.__v;
  return plainNote as Note;
}

export async function getNotes(userId: string): Promise<Note[]> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    console.error('Invalid or missing userId for getNotes');
    return [];
  }

  const conn = await dbConnect();
  if (!conn) {
    const store = getMockStore();
    return store.notes
      .filter((n) => n.createdBy === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map((n) => ({ ...n }));
  }

  const noteDocs = await NoteModel.find({ createdBy: new mongoose.Types.ObjectId(userId) })
    .sort({ updatedAt: -1 })
    .lean();

  return noteDocs.map(processLeanNote);
}

export async function createNote(userId: string, noteData: Pick<Note, 'title' | 'description'>): Promise<Note> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('User ID is invalid or missing for note creation.');
  }

  const conn = await dbConnect();
  if (!conn) {
    const store = getMockStore();
    const now = new Date().toISOString();
    const newNote: Note = {
      id: generateObjectId(),
      title: noteData.title,
      description: noteData.description || '',
      isLocked: false,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    store.notes.unshift(newNote);
    return { ...newNote };
  }

  const newNoteDoc = new NoteModel({
    ...noteData,
    createdBy: new mongoose.Types.ObjectId(userId),
    isLocked: false,
  });
  await newNoteDoc.save();

  const createdNote = await NoteModel.findById(newNoteDoc._id).lean();
  if (!createdNote) {
    throw new Error('Failed to retrieve newly created note.');
  }

  return processLeanNote(createdNote);
}

type NoteUpdatePayload = Partial<Pick<Note, 'title' | 'description' | 'isLocked'>>;

export async function updateNote(userId: string, noteId: string, updates: NoteUpdatePayload): Promise<Note | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId) || !mongoose.Types.ObjectId.isValid(noteId)) {
    return null;
  }

  const conn = await dbConnect();
  if (!conn) {
    const store = getMockStore();
    const idx = store.notes.findIndex((n) => n.id === noteId && n.createdBy === userId);
    if (idx === -1) return null;
    store.notes[idx] = {
      ...store.notes[idx],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    return { ...store.notes[idx] };
  }

  const updatedNoteDoc = await NoteModel.findOneAndUpdate(
    { _id: noteId, createdBy: new mongoose.Types.ObjectId(userId) },
    { $set: updates },
    { new: true }
  ).lean();

  return updatedNoteDoc ? processLeanNote(updatedNoteDoc) : null;
}

export async function deleteNote(userId: string, noteId: string): Promise<{ deletedNoteId: string }> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId) || !mongoose.Types.ObjectId.isValid(noteId)) {
    throw new Error('Invalid ID provided for deletion.');
  }

  const conn = await dbConnect();
  if (!conn) {
    const store = getMockStore();
    const idx = store.notes.findIndex((n) => n.id === noteId && n.createdBy === userId);
    if (idx === -1) {
      throw new Error("Note not found, or you don't have permission to delete it.");
    }
    store.notes.splice(idx, 1);
    return { deletedNoteId: noteId };
  }

  const result = await NoteModel.findOneAndDelete({
    _id: new mongoose.Types.ObjectId(noteId),
    createdBy: new mongoose.Types.ObjectId(userId),
  }).lean();

  if (!result) {
    throw new Error("Note not found, or you don't have permission to delete it.");
  }
  return { deletedNoteId: noteId };
}
