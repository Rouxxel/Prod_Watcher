package com.prodwatch.api.service;

import static com.prodwatch.api.dto.warehouse.WarehouseAddressCheck.Outcome.*;

import java.io.IOException;
import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.function.BiPredicate;
import java.util.regex.Pattern;

import com.prodwatch.api.dto.warehouse.WarehouseAddress;
import com.prodwatch.api.dto.warehouse.WarehouseAddressCheck.Outcome;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

@Service
public class WarehouseAddressVerifier {

    private static final Pattern SPACES = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);
    private final Lookup lookup;

    public WarehouseAddressVerifier(ObjectProvider<Lookup> lookups) {
        lookup = lookups.getIfAvailable(() -> address -> List.of());
    }

    /**
     * An approved server adapter returns plausible candidates including conflicting locations.
     * It must preserve ambiguity and use normalized geography codes from the result, independent
     * of the requested location. Use STREET only for independently established street evidence.
     */
    public interface Lookup {
        List<Candidate> find(WarehouseAddress address) throws IOException, InterruptedException;
    }

    public enum Precision { STREET, AREA }

    public record Candidate(String streetAddress, String countryCode, String regionCode, Precision precision) {}

    public Outcome verify(WarehouseAddress address, BiPredicate<String, String> validLocation) {
        List<Candidate> candidates;
        try {
            candidates = lookup.find(address);
        } catch (IOException e) {
            return UNVERIFIED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return UNVERIFIED;
        }
        if (candidates == null) {
            return UNVERIFIED;
        }
        String street = normalize(address.streetAddress());
        var streets = candidates.stream()
                .filter(Objects::nonNull)
                .filter(candidate -> candidate.precision() == Precision.STREET)
                .toList();
        if (streets.size() != 1) {
            return UNVERIFIED;
        }
        Candidate candidate = streets.get(0);
        if (candidate.streetAddress() == null || !street.equals(normalize(candidate.streetAddress()))
                || !validLocation.test(candidate.countryCode(), candidate.regionCode())) {
            return UNVERIFIED;
        }
        if (!address.countryCode().equals(candidate.countryCode())) {
            return COUNTRY_MISMATCH;
        }
        return Objects.equals(address.regionCode(), candidate.regionCode()) ? MATCHED : REGION_MISMATCH;
    }

    private static String normalize(String street) {
        String normalized = Normalizer.normalize(street, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
        return SPACES.matcher(normalized).replaceAll(" ").strip();
    }
}
