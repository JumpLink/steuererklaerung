export {
    paperlessDocuments,
    paperlessDocument,
    paperlessDocumentTypes,
    paperlessDocumentType,
    paperlessCorrespondents,
    paperlessCorrespondentsAll,
    paperlessCorrespondent,
    paperlessTagsAll,
    paperlessTags,
    paperlessTag,
    paperlessCustomFields,
    paperlessCustomField,
    paperlessTask,
} from './read.ts';

export { setupPaperlessFields, type SetupPaperlessFieldsResult } from './setup.ts';

export {
    extractInvoiceFieldsFromContent,
    buildInvoiceCustomFieldsPayload,
    runInvoiceExtractionForDocument,
    extractInvoiceFields,
    MAX_CONTENT_LENGTH,
    type ExtractedInvoiceFields,
    type ExtractInvoiceFieldsResult,
    type ExtractInvoiceFieldsOptions,
    type ExtractedDocument,
    type InvoiceDocumentTypeKey,
} from './extract-invoice.ts';

export {
    findDuplicateInvoices,
    mergeDuplicateInvoices,
    type DuplicateInvoiceGroup,
    type MergeDuplicatesResult,
} from './find-duplicates.ts';

export {
    reviewMetadata,
    type ReviewMetadataOptions,
    type ReviewMetadataResult,
    type ReviewedDocument,
} from './review-metadata.ts';

export { getDocumentTypeHandlers, type DocumentTypeHandler } from './type-handlers.ts';

export {
    classifyDocuments,
    type ClassifyDocumentsOptions,
    type ClassifyDocumentsResult,
    type ClassifiedDocument,
} from './classify-documents.ts';
