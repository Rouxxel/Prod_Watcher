package com.prodwatch.api.dto.product;

import java.io.IOException;
import java.math.BigDecimal;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.fasterxml.jackson.databind.deser.std.StdDeserializer;
import com.prodwatch.api.entity.ProductUnit;

public record ProductUnits(
        ProductUnit baseUnit,
        @JsonDeserialize(using = ProductUnits.PrecisionDeserializer.class) Integer quantityPrecision,
        BigDecimal unitsPerCase,
        @JsonDeserialize(using = ProductUnits.BarcodeDeserializer.class) String baseBarcode,
        @JsonDeserialize(using = ProductUnits.BarcodeDeserializer.class) String caseBarcode) {

    public static final ProductUnits PIECES = new ProductUnits(ProductUnit.PIECE, 0, null, null, null);

    static final class BarcodeDeserializer extends StdDeserializer<String> {
        BarcodeDeserializer() {
            super(String.class);
        }

        @Override
        public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING)) {
                return context.reportInputMismatch(String.class, "A barcode must be a JSON string");
            }
            return parser.getText();
        }
    }

    static final class PrecisionDeserializer extends StdDeserializer<Integer> {
        PrecisionDeserializer() {
            super(Integer.class);
        }

        @Override
        public Integer deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT)) {
                return context.reportInputMismatch(Integer.class, "Quantity precision must be an integer");
            }
            return parser.getIntValue();
        }
    }
}
