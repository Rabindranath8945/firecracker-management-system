"use client";

import { Loader2, Trash2 } from "lucide-react";

import ConfirmDialog from "./ConfirmDialog";

import { AlertDialogAction } from "@/components/ui/alert-dialog";

interface DeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;

  entityName: string;
  entityType: string;

  loading?: boolean;
  draftOnly?: boolean;

  onConfirm: () => void | Promise<void>;
}

export default function DeleteDialog({
  open,
  onOpenChange,
  entityName,
  entityType,
  loading = false,
  draftOnly = false,
  onConfirm,
}: DeleteDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      loading={loading}
      title={draftOnly ? "Queue deactivation" : `Delete ${entityType}`}
      description={
        draftOnly
          ? `Save a deactivation draft for "${entityName}"? The server record remains unchanged until reviewed and accepted.`
          : `Are you sure you want to delete "${entityName}"? This action cannot be undone.`
      }
      onConfirm={onConfirm}
      confirmButton={
        <AlertDialogAction
          className="bg-red-600 hover:bg-red-700"
          disabled={loading}
          onClick={(e) => {
            e.preventDefault();
            void onConfirm();
          }}
        >
          {loading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {draftOnly ? "Saving draft..." : "Deleting..."}
            </>
          ) : (
            <>
              <Trash2 className="mr-2 h-4 w-4" />
              {draftOnly ? "Save draft" : "Delete"}
            </>
          )}
        </AlertDialogAction>
      }
    />
  );
}
