package com.prodwatch.api.dto.settings;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Collection;
import java.util.Collections;
import java.util.Currency;
import java.util.Map;
import java.util.Properties;
import java.util.TreeMap;

public record CurrencyUnit(String code, int minorUnits) {
    private static final Map<String, CurrencyUnit> UNITS = load();

    private static Map<String, CurrencyUnit> load() {
        Map<String, CurrencyUnit> units = new TreeMap<>();
        // Preserve currencies accepted before regional pricing, including historical codes.
        for (Currency currency : Currency.getAvailableCurrencies()) {
            int digits = currency.getDefaultFractionDigits();
            if (digits >= 0 && digits <= 4) {
                units.put(currency.getCurrencyCode(), new CurrencyUnit(currency.getCurrencyCode(), digits));
            }
        }
        Properties current = new Properties();
        try (InputStream stream = CurrencyUnit.class.getResourceAsStream("/iso4217.properties")) {
            current.load(stream);
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        for (String code : current.stringPropertyNames()) {
            units.put(code, new CurrencyUnit(code, Integer.parseInt(current.getProperty(code))));
        }
        return Collections.unmodifiableMap(units);
    }

    public static Collection<CurrencyUnit> all() {
        return UNITS.values();
    }

    public static CurrencyUnit find(String code) {
        return UNITS.get(code);
    }
}
