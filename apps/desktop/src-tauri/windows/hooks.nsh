; DreamPDF writes Explorer's "Merge with DreamPDF" entry (current user) when it starts.
; Remove it again when DreamPDF is uninstalled.
!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.png\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.webp\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.bmp\shell\DreamPDF.Merge"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.gif\shell\DreamPDF.Merge"
!macroend
