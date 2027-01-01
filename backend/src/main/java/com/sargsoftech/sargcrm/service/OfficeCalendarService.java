package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.CalendarDayRequest;
import com.sargsoftech.sargcrm.dto.CalendarDayResponse;
import com.sargsoftech.sargcrm.entity.CalendarDayType;
import com.sargsoftech.sargcrm.entity.OfficeCalendarDay;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.OfficeCalendarRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

@Service
public class OfficeCalendarService {

    private final OfficeCalendarRepository calendar;
    private final AuditService auditService;

    public OfficeCalendarService(OfficeCalendarRepository calendar, AuditService auditService) {
        this.calendar = calendar;
        this.auditService = auditService;
    }

    @Transactional(readOnly = true)
    public boolean isWorkingDay(LocalDate date) {
        Optional<OfficeCalendarDay> override = calendar.findById(date);
        if (override.isPresent()) {
            return override.get().getDayType() == CalendarDayType.WORKING_SATURDAY;
        }
        return date.getDayOfWeek() != DayOfWeek.SUNDAY;
    }

    @Transactional(readOnly = true)
    public boolean isHoliday(LocalDate date) {
        return !isWorkingDay(date);
    }

    @Transactional(readOnly = true)
    public Map<LocalDate, CalendarDayType> overrides(LocalDate from, LocalDate to) {
        if (to.isBefore(from)) {
            return Map.of();
        }
        return calendar.findAllByDateBetweenOrderByDateAsc(from, to)
                .stream()
                .collect(Collectors.toMap(OfficeCalendarDay::getDate, OfficeCalendarDay::getDayType));
    }

    @Transactional(readOnly = true)
    public int countWorkingDays(LocalDate from, LocalDate to) {
        if (to.isBefore(from)) {
            return 0;
        }
        Map<LocalDate, CalendarDayType> overrides = overrides(from, to);
        int count = 0;
        for (LocalDate day = from; !day.isAfter(to); day = day.plusDays(1)) {
            CalendarDayType override = overrides.get(day);
            if (override == CalendarDayType.WORKING_SATURDAY
                    || (override == null && day.getDayOfWeek() != DayOfWeek.SUNDAY)) {
                count++;
            }
        }
        return count;
    }

    @Transactional(readOnly = true)
    public List<CalendarDayResponse> month(YearMonth month) {
        return calendar.findAllByDateBetweenOrderByDateAsc(month.atDay(1), month.atEndOfMonth())
                .stream()
                .map(CalendarDayResponse::from)
                .toList();
    }

    @Transactional
    public CalendarDayResponse setDay(LocalDate date, CalendarDayRequest request, String actorId) {
        if (request.dayType() == CalendarDayType.WORKING_SATURDAY && date.getDayOfWeek() != DayOfWeek.SATURDAY) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Working Saturday overrides can only be set on Saturdays");
        }
        OfficeCalendarDay day = calendar.findById(date)
                .orElseGet(() -> new OfficeCalendarDay(date, request.dayType(), request.label(), actorId));
        day.update(request.dayType(), cleanLabel(request.label()), actorId);
        OfficeCalendarDay saved = calendar.save(day);
        auditService.record(actorId, "OFFICE_CALENDAR_DAY_UPDATED", "office_calendar_day", date.toString());
        return CalendarDayResponse.from(saved);
    }

    @Transactional
    public void removeOverride(LocalDate date, String actorId) {
        if (calendar.existsById(date)) {
            calendar.deleteById(date);
            auditService.record(actorId, "OFFICE_CALENDAR_DAY_REMOVED", "office_calendar_day", date.toString());
        }
    }

    private String cleanLabel(String label) {
        return label == null || label.isBlank() ? null : label.trim();
    }
}
