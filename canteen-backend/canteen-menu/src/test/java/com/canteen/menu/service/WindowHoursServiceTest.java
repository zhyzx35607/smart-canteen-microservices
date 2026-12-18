package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.menu.dto.WindowHoursRequest;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.entity.WindowHoursPause;
import com.canteen.menu.entity.WindowHoursPeriod;
import com.canteen.menu.mapper.MerchantMapper;
import com.canteen.menu.mapper.WindowHoursPauseMapper;
import com.canteen.menu.mapper.WindowHoursPeriodMapper;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class WindowHoursServiceTest {

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private final MerchantMapper merchants = mock(MerchantMapper.class);
    private final WindowHoursPeriodMapper periods = mock(WindowHoursPeriodMapper.class);
    private final WindowHoursPauseMapper pauses = mock(WindowHoursPauseMapper.class);

    @Test
    void usesLeftClosedRightOpenPeriodsAndFindsTheNextOpening() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(lunchAndDinner());
        when(pauses.selectById(7L)).thenReturn(null);

        var lunch = service("2026-12-08T11:00:00").getStatus(7L);
        assertEquals("OPEN", lunch.getStatus());
        assertTrue(lunch.getAcceptingOrders());

        var gap = service("2026-12-08T14:00:00").getStatus(7L);
        assertEquals("CLOSED", gap.getStatus());
        assertFalse(gap.getAcceptingOrders());
        assertEquals(LocalDateTime.parse("2026-12-08T17:00:00"), gap.getNextOpenAt());
        assertEquals(2, gap.getTodayPeriods().size());

        var afterDinner = service("2026-12-08T20:00:00").getStatus(7L);
        assertEquals("CLOSED", afterDinner.getStatus());
        assertEquals(LocalDateTime.parse("2026-12-15T11:00:00"), afterDinner.getNextOpenAt());
    }

    @Test
    void emptyScheduleIsUnconfiguredWithoutANextOpening() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        when(pauses.selectById(7L)).thenReturn(null);

        var status = service("2026-12-08T10:00:00").getStatus(7L);

        assertEquals("UNCONFIGURED", status.getStatus());
        assertFalse(status.getAcceptingOrders());
        assertTrue(status.getTodayPeriods().isEmpty());
        assertTrue(status.getWeeklyPeriods().isEmpty());
        assertNull(status.getNextOpenAt());
    }

    @Test
    void activePauseRemainsVisibleWhenNoWeeklyScheduleIsConfigured() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        WindowHoursPause pause = new WindowHoursPause();
        pause.setPaused(true);
        pause.setResumeAt(LocalDateTime.parse("2026-12-08T13:30:00"));
        pause.setPauseReason("设备检修");
        when(pauses.selectById(7L)).thenReturn(pause);

        var status = service("2026-12-08T12:00:00").getStatus(7L);

        assertEquals("PAUSED", status.getStatus());
        assertFalse(status.getAcceptingOrders());
        assertEquals("设备检修", status.getPauseReason());
        assertEquals(LocalDateTime.parse("2026-12-08T13:30:00"), status.getResumeAt());
        assertNull(status.getNextOpenAt());
    }

    @Test
    void pauseBlocksOrderingUntilResumeAndThenFollowsSchedule() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(lunchAndDinner());
        WindowHoursPause pause = new WindowHoursPause();
        pause.setPaused(true);
        pause.setResumeAt(LocalDateTime.parse("2026-12-08T13:30:00"));
        pause.setPauseReason("设备检修");
        when(pauses.selectById(7L)).thenReturn(pause);

        var paused = service("2026-12-08T12:00:00").getStatus(7L);
        assertEquals("PAUSED", paused.getStatus());
        assertFalse(paused.getAcceptingOrders());
        assertEquals(LocalDateTime.parse("2026-12-08T13:30:00"), paused.getNextOpenAt());
        assertEquals("设备检修", paused.getPauseReason());

        var resumed = service("2026-12-08T13:30:00").getStatus(7L);
        assertEquals("OPEN", resumed.getStatus());
        assertTrue(resumed.getAcceptingOrders());
        assertNull(resumed.getResumeAt());
    }

    @Test
    void pauseEndingDuringLunchBreakShowsDinnerAsNextOpening() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(lunchAndDinner());
        WindowHoursPause pause = new WindowHoursPause();
        pause.setPaused(true);
        pause.setResumeAt(LocalDateTime.parse("2026-12-08T15:00:00"));
        pause.setPauseReason("设备检修");
        when(pauses.selectById(7L)).thenReturn(pause);

        var status = service("2026-12-08T12:00:00").getStatus(7L);

        assertEquals("PAUSED", status.getStatus());
        assertFalse(status.getAcceptingOrders());
        assertEquals(LocalDateTime.parse("2026-12-08T17:00:00"), status.getNextOpenAt());
    }

    @Test
    void existingPauseWithoutAResumeTimeKeepsNextOpeningUnknown() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        when(periods.selectList(any(LambdaQueryWrapper.class))).thenReturn(lunchAndDinner());
        WindowHoursPause pause = new WindowHoursPause();
        pause.setPaused(true);
        pause.setPauseReason("设备检修");
        when(pauses.selectById(7L)).thenReturn(pause);

        var status = service("2026-12-08T12:00:00").getStatus(7L);

        assertEquals("PAUSED", status.getStatus());
        assertFalse(status.getAcceptingOrders());
        assertNull(status.getResumeAt());
        assertNull(status.getNextOpenAt());
        assertEquals("设备检修", status.getPauseReason());
    }

    @Test
    void rejectsOverlappingAndCrossMidnightPeriods() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        WindowHoursService service = service("2026-12-08T10:00:00");
        WindowHoursRequest request = new WindowHoursRequest();
        request.setWeeklyPeriods(List.of(
                period(2, "11:00", "14:00"), period(2, "13:00", "15:00")));
        assertThrows(BusinessException.class, () -> service.save(7L, request));

        request.setWeeklyPeriods(List.of(period(2, "22:00", "02:00")));
        assertThrows(BusinessException.class, () -> service.save(7L, request));
    }

    @Test
    void pauseRequiresAFutureResumeTimeAndANonBlankReasonBeforeSaving() {
        when(merchants.selectById(7L)).thenReturn(new Merchant());
        WindowHoursService service = service("2026-12-08T10:00:00");

        WindowHoursRequest missingFutureResume = pauseRequest("2026-12-08T10:00:00", "设备检修");
        var resumeError = assertThrows(BusinessException.class, () -> service.save(7L, missingFutureResume));
        assertTrue(resumeError.getMessage().contains("未来的预计恢复时间"));

        WindowHoursRequest missingReason = pauseRequest("2026-12-08T10:30:00", "  ");
        var reasonError = assertThrows(BusinessException.class, () -> service.save(7L, missingReason));
        assertTrue(reasonError.getMessage().contains("需要填写说明"));

        verify(periods, never()).delete(any(LambdaQueryWrapper.class));
    }

    private WindowHoursService service(String localDateTime) {
        Clock clock = Clock.fixed(Instant.parse(localDateTime + "+08:00").atZone(ZONE).toInstant(), ZONE);
        return new WindowHoursService(merchants, periods, pauses, clock);
    }

    private static List<WindowHoursPeriod> lunchAndDinner() {
        return List.of(row(2, "11:00", "14:00"), row(2, "17:00", "20:00"));
    }

    private static WindowHoursPeriod row(int day, String open, String close) {
        WindowHoursPeriod period = new WindowHoursPeriod();
        period.setDayOfWeek(day);
        period.setOpenTime(LocalTime.parse(open));
        period.setCloseTime(LocalTime.parse(close));
        return period;
    }

    private static WindowHoursRequest.Period period(int day, String open, String close) {
        WindowHoursRequest.Period period = new WindowHoursRequest.Period();
        period.setDayOfWeek(day);
        period.setOpenTime(LocalTime.parse(open));
        period.setCloseTime(LocalTime.parse(close));
        return period;
    }

    private static WindowHoursRequest pauseRequest(String resumeAt, String reason) {
        WindowHoursRequest request = new WindowHoursRequest();
        request.setPaused(true);
        request.setResumeAt(LocalDateTime.parse(resumeAt));
        request.setPauseReason(reason);
        return request;
    }
}
