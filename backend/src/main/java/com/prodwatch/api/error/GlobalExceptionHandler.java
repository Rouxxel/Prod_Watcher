/**
 * #############################################################################
 * ### Global exception handler
 * ###
 * ### @file GlobalExceptionHandler.java
 * ### @author Sebastian Russo
 * ### @date 2026
 * #############################################################################
 *
 * Centralizes how exceptions become HTTP responses, so controllers stay clean.
 * the 429 handler plus FastAPI's built-in validation/HTTPException handling.
 *
 * Mappings:
 *   RateLimitExceededException        -> 429 Too Many Requests
 *   Validators.ValidationException    -> 400 Bad Request (carries its own code)
 *   ResourceNotFoundException         -> 404 Not Found
 *   MethodArgumentNotValidException   -> 400 Bad Request (DTO bean-validation)
 *   NoResourceFoundException          -> 404 Not Found (missing static resource / route)
 *   Exception (catch-all)             -> 500 Internal Server Error
 */
package com.prodwatch.api.error;

import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.product.ProductUpdate;
import com.prodwatch.api.util.CustomLogger;
import com.prodwatch.api.util.Validators;

import java.io.IOException;
import java.util.List;

import org.springframework.validation.FieldError;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(AsyncRequestNotUsableException.class)
    public void handleAsyncClientDisconnect(AsyncRequestNotUsableException ex) {
        CustomLogger.debug("Client disconnected before response completed: " + ex.getMessage());
    }

    @ExceptionHandler(RateLimitExceededException.class)
    public ResponseEntity<ErrorResponse> handleRateLimit(RateLimitExceededException ex) {
        return build(HttpStatus.TOO_MANY_REQUESTS, ex.getMessage());
    }

    @ExceptionHandler(Validators.ValidationException.class)
    public ResponseEntity<ErrorResponse> handleValidation(Validators.ValidationException ex) {
        // The validator carries an HTTP-style status code (typically 400).
        HttpStatus status = HttpStatus.resolve(ex.getStatusCode());
        if (status == null) {
            status = HttpStatus.BAD_REQUEST;
        }
        return build(status, ex.getMessage(), "VALIDATION_FAILED", null);
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<ErrorResponse> handleNotFound(ResourceNotFoundException ex) {
        return build(HttpStatus.NOT_FOUND, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> handleBeanValidation(MethodArgumentNotValidException ex) {
        String detail = ex.getBindingResult().getFieldErrors().stream()
                .map(fe -> fe.getField() + ": " + fe.getDefaultMessage())
                .reduce((a, b) -> a + "; " + b)
                .orElse("Validation failed");
        var target = ex.getBindingResult().getTarget();
        boolean productRequest = target instanceof ProductCreate || target instanceof ProductUpdate;
        String code = ex.getBindingResult().getFieldErrors().stream()
                .map(field -> field.getField())
                .map(path -> path.substring(path.lastIndexOf('.') + 1))
                .map(field -> switch (field) {
                    case "email", "contactEmail" -> "INVALID_EMAIL";
                    case "sku" -> "INVALID_SKU";
                    case "qty" -> "INVALID_QUANTITY";
                    default -> productRequest ? productValidationCode(field) : "VALIDATION_FAILED";
                })
                .filter(value -> !value.equals("VALIDATION_FAILED"))
                .findFirst().orElse("VALIDATION_FAILED");
        var issues = ex.getBindingResult().getFieldErrors().stream()
                .map(GlobalExceptionHandler::validationIssue)
                .distinct()
                .limit(8)
                .toList();
        return build(HttpStatus.BAD_REQUEST, detail, code, null, issues);
    }

    private static ErrorResponse.ValidationIssue validationIssue(FieldError error) {
        String path = error.getField();
        String field = path.substring(path.lastIndexOf('.') + 1).replaceFirst("\\[\\d+\\]$", "");
        String constraint = error.getCode();
        String reason = switch (constraint == null ? "" : constraint) {
            case "NotNull", "NotBlank", "NotEmpty" -> "required";
            case "Size", "Length" -> "size";
            case "Min", "Max", "DecimalMin", "DecimalMax", "Digits", "Positive", "PositiveOrZero",
                    "Negative", "NegativeOrZero" -> "range";
            case "Pattern", "Email", "typeMismatch" -> "format";
            default -> "invalid";
        };
        return new ErrorResponse.ValidationIssue(field, reason);
    }

    private static String productValidationCode(String field) {
        return switch (field) {
            case "name" -> "INVALID_PRODUCT_NAME";
            case "category" -> "INVALID_PRODUCT_CATEGORY";
            case "price" -> "INVALID_PRODUCT_PRICE";
            case "priceCurrency" -> "INVALID_PRODUCT_CURRENCY";
            case "warehouseId" -> "PRODUCT_WAREHOUSE_REQUIRED";
            case "lowStockThreshold" -> "INVALID_PRODUCT_LOW_STOCK";
            case "images" -> "INVALID_PRODUCT_IMAGE";
            case "supplierName", "partNumber" -> "INVALID_SUPPLIER_REFERENCE";
            default -> "VALIDATION_FAILED";
        };
    }

    @ExceptionHandler({ServletRequestBindingException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ErrorResponse> handleInvalidParameter(Exception ex) {
        return build(HttpStatus.BAD_REQUEST, "Missing or invalid request parameter or header", "VALIDATION_FAILED",
                null, List.of(new ErrorResponse.ValidationIssue(null, "parameter")));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ErrorResponse> handleUnreadableBody(HttpMessageNotReadableException ex) {
        return build(HttpStatus.BAD_REQUEST, "Request body contains invalid data", "VALIDATION_FAILED",
                null, List.of(new ErrorResponse.ValidationIssue(null, "body")));
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<Void> handleNoResourceFound(NoResourceFoundException ex) {
        return ResponseEntity.notFound().build();
    }

    @ExceptionHandler(UnauthorizedException.class)
    public ResponseEntity<ErrorResponse> handleUnauthorized(UnauthorizedException ex) {
        return build(HttpStatus.UNAUTHORIZED, ex.getMessage());
    }

    @ExceptionHandler(ForbiddenException.class)
    public ResponseEntity<ErrorResponse> handleForbidden(ForbiddenException ex) {
        return build(HttpStatus.FORBIDDEN, ex.getMessage());
    }

    @ExceptionHandler(OperationKeyConflictException.class)
    public ResponseEntity<ErrorResponse> handleOperationConflict(OperationKeyConflictException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(ExternalSaleReferenceConflictException.class)
    public ResponseEntity<ErrorResponse> handleExternalReferenceConflict(ExternalSaleReferenceConflictException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler({WarehouseAssignmentConflictException.class, WarehouseAddressReviewConflictException.class})
    public ResponseEntity<ErrorResponse> handleWarehouseConflict(BusinessRuleException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(StockCountConflictException.class)
    public ResponseEntity<ErrorResponse> handleStockCountConflict(StockCountConflictException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(OpeningImportConflictException.class)
    public ResponseEntity<ErrorResponse> handleOpeningConflict(OpeningImportConflictException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(BusinessRuleException.class)
    public ResponseEntity<ErrorResponse> handleBusinessRule(BusinessRuleException ex) {
        return build(HttpStatus.UNPROCESSABLE_ENTITY, ex.getMessage(), ex.getCode(), null);
    }

    @ExceptionHandler(InsufficientStockException.class)
    public ResponseEntity<ErrorResponse> handleInsufficientStock(InsufficientStockException ex) {
        return build(HttpStatus.CONFLICT, ex.getMessage(), "INSUFFICIENT_STOCK", ex.quantities());
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleUnexpected(Exception ex) {
        if (isClientDisconnect(ex)) {
            CustomLogger.debug("Client disconnected: " + ex.getMessage());
            return null;
        }
        CustomLogger.error("Unhandled exception: " + ex.getMessage());
        return build(HttpStatus.INTERNAL_SERVER_ERROR, "An unexpected error occurred.");
    }

    private static boolean isClientDisconnect(Throwable ex) {
        for (Throwable current = ex; current != null; current = current.getCause()) {
            if (current instanceof AsyncRequestNotUsableException) {
                return true;
            }
            if (current instanceof IOException ioe) {
                String message = ioe.getMessage();
                if (message != null) {
                    String lower = message.toLowerCase();
                    if (lower.contains("connection reset")
                            || lower.contains("broken pipe")
                            || lower.contains("connection aborted")
                            || lower.contains("aborted by the software")) {
                        return true;
                    }
                }
            }
            if ("ClientAbortException".equals(current.getClass().getSimpleName())) {
                return true;
            }
        }
        return false;
    }

    private ResponseEntity<ErrorResponse> build(HttpStatus status, String detail) {
        return build(status, detail, null, null);
    }

    private ResponseEntity<ErrorResponse> build(HttpStatus status, String detail, String code,
            ErrorResponse.StockParameters params) {
        return build(status, detail, code, params, List.of());
    }

    private ResponseEntity<ErrorResponse> build(HttpStatus status, String detail, String code,
            ErrorResponse.StockParameters params, List<ErrorResponse.ValidationIssue> issues) {
        if (status.is5xxServerError()) {
            CustomLogger.error(status.value() + " " + status.getReasonPhrase() + ": " + detail);
        } else {
            CustomLogger.warning(status.value() + " " + status.getReasonPhrase() + ": " + detail);
        }
        ErrorResponse body = new ErrorResponse(status.value(), status.getReasonPhrase(), detail, code, params, issues);
        return ResponseEntity.status(status).body(body);
    }
}
