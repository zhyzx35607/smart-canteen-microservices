package com.canteen.menu.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.canteen.common.exception.BusinessException;
import com.canteen.common.result.ResultCode;
import com.canteen.menu.dto.WindowHoursRequest;
import com.canteen.menu.dto.WindowHoursVO;
import com.canteen.menu.entity.Merchant;
import com.canteen.menu.entity.WindowHoursPause;
import com.canteen.menu.entity.WindowHoursPeriod;
import com.canteen.menu.mapper.MerchantMapper;
import com.canteen.menu.mapper.WindowHoursPauseMapper;
import com.canteen.menu.mapper.WindowHoursPeriodMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class WindowHoursService {

    private final MerchantMapper merchantMapper;
    private final WindowHoursPeriodMapper periodMapper;
    private final WindowHoursPauseMapper pauseMapper;
    private final Clock clock;

    public WindowHoursVO getStatus(Long merchantId) {
        requireMerchant(merchantId);
        return view(merchantId);
    }

    @Transactional
    public WindowHoursVO save(Long merchantId, WindowHoursRequest request) {
        requireMerchant(merchantId);
        if (request == null) {
            throw invalid("缺少营业时间配置");
        }
        List<WindowHoursRequest.Period> periods = request.getWeeklyPeriods() == null
                ? List.of() : request.getWeeklyPeriods();
        validatePeriods(periods);

        LocalDateTime now = LocalDateTime.now(clock);
        boolean paused = Boolean.TRUE.equals(request.getPaused());
        if (paused) {
            if (request.getResumeAt() == null || !request.getResumeAt().isAfter(now)) {
                throw invalid("临时暂停需要填写未来的预计恢复时间");
            }
            if (request.getPauseReason() == null || request.getPauseReason().isBlank()) {
                throw invalid("临时暂停需要填写说明");
            }
            if (request.getPauseReason().length() > 200) {
                throw invalid("暂停说明不能超过 200 个字");
            }
        }

        periodMapper.delete(new LambdaQueryWrapper<WindowHoursPeriod>()
                .eq(WindowHoursPeriod::getMerchantId, merchantId));
        for (WindowHoursRequest.Period period : periods) {
            WindowHoursPeriod row = new WindowHoursPeriod();
            row.setMerchantId(merchantId);
            row.setDayOfWeek(period.getDayOfWeek());
            row.setOpenTime(period.getOpenTime());
            row.setCloseTime(period.getCloseTime());
            periodMapper.insert(row);
        }

        WindowHoursPause pause = pauseMapper.selectById(merchantId);
        boolean newPause = pause == null;
        if (pause == null) {
            pause = new WindowHoursPause();
            pause.setMerchantId(merchantId);
        }
        pause.setPaused(paused);
        pause.setResumeAt(paused ? request.getResumeAt() : null);
        pause.setPauseReason(paused ? request.getPauseReason().trim() : null);
        if (newPause) {
            pauseMapper.insert(pause);
        } else {
            pauseMapper.updateById(pause);
        }
        return view(merchantId);
    }

    private WindowHoursVO view(Long merchantId) {
        List<WindowHoursVO.WeeklyPeriod> weekly = periodMapper.selectList(
                        new LambdaQueryWrapper<WindowHoursPeriod>()
                                .eq(WindowHoursPeriod::getMerchantId, merchantId)
                                .orderByAsc(WindowHoursPeriod::getDayOfWeek)
                                .orderByAsc(WindowHoursPeriod::getOpenTime))
                .stream()
                .map(p -> new WindowHoursVO.WeeklyPeriod(p.getDayOfWeek(), p.getOpenTime(), p.getCloseTime()))
                .toList();

        LocalDateTime now = LocalDateTime.now(clock);
        LocalDate today = now.toLocalDate();
        LocalTime time = now.toLocalTime();
        int dayOfWeek = today.getDayOfWeek().getValue();
        List<WindowHoursVO.Period> todayPeriods = weekly.stream()
                .filter(p -> p.getDayOfWeek() == dayOfWeek)
                .map(p -> new WindowHoursVO.Period(p.getOpenTime(), p.getCloseTime()))
                .toList();
        boolean scheduledOpen = todayPeriods.stream()
                .anyMatch(p -> !time.isBefore(p.getStartTime()) && time.isBefore(p.getEndTime()));

        WindowHoursPause pause = pauseMapper.selectById(merchantId);
        boolean isPaused = pause != null && Boolean.TRUE.equals(pause.getPaused())
                && (pause.getResumeAt() == null || now.isBefore(pause.getResumeAt()));
        WindowHoursVO result = new WindowHoursVO();
        String status = isPaused ? "PAUSED"
                : weekly.isEmpty() ? "UNCONFIGURED" : scheduledOpen ? "OPEN" : "CLOSED";
        result.setStatus(status);
        result.setAcceptingOrders("OPEN".equals(status));
        result.setTodayPeriods(todayPeriods);
        result.setWeeklyPeriods(weekly);
        result.setResumeAt("PAUSED".equals(status) ? pause.getResumeAt() : null);
        result.setPauseReason("PAUSED".equals(status) ? pause.getPauseReason() : null);
        if ("PAUSED".equals(status)) {
            result.setNextOpenAt(pause.getResumeAt() == null ? null
                    : nextOpenAt(weekly, pause.getResumeAt()));
        } else if ("CLOSED".equals(status)) {
            result.setNextOpenAt(nextOpenAt(weekly, now));
        }
        return result;
    }

    private LocalDateTime nextOpenAt(List<WindowHoursVO.WeeklyPeriod> weekly, LocalDateTime earliest) {
        Map<Integer, List<WindowHoursVO.WeeklyPeriod>> byDay = weekly.stream()
                .collect(Collectors.groupingBy(WindowHoursVO.WeeklyPeriod::getDayOfWeek));
        for (int offset = 0; offset <= 7; offset++) {
            LocalDate date = earliest.toLocalDate().plusDays(offset);
            LocalTime after = offset == 0 ? earliest.toLocalTime() : LocalTime.MIN;
            for (WindowHoursVO.WeeklyPeriod period : byDay.getOrDefault(date.getDayOfWeek().getValue(), List.of())) {
                if (after.isBefore(period.getOpenTime()) || after.equals(period.getOpenTime())) {
                    return LocalDateTime.of(date, period.getOpenTime());
                }
                if (after.isBefore(period.getCloseTime())) {
                    return LocalDateTime.of(date, after);
                }
            }
        }
        return null;
    }

    private void validatePeriods(List<WindowHoursRequest.Period> periods) {
        List<WindowHoursRequest.Period> sorted = new ArrayList<>(periods);
        for (WindowHoursRequest.Period p : sorted) {
            if (p == null || p.getDayOfWeek() == null || p.getDayOfWeek() < 1 || p.getDayOfWeek() > 7
                    || p.getOpenTime() == null || p.getCloseTime() == null
                    || !p.getCloseTime().isAfter(p.getOpenTime())) {
                throw invalid("营业时段必须是同一天内的有效起止时间，且结束时间晚于开始时间");
            }
        }
        sorted.sort(Comparator.comparing(WindowHoursRequest.Period::getDayOfWeek)
                .thenComparing(WindowHoursRequest.Period::getOpenTime));
        for (int i = 1; i < sorted.size(); i++) {
            WindowHoursRequest.Period previous = sorted.get(i - 1);
            WindowHoursRequest.Period current = sorted.get(i);
            if (Objects.equals(previous.getDayOfWeek(), current.getDayOfWeek())
                    && current.getOpenTime().isBefore(previous.getCloseTime())) {
                throw invalid("同一星期的营业时段不能重叠");
            }
        }
    }

    private void requireMerchant(Long merchantId) {
        if (merchantId == null || merchantMapper.selectById(merchantId) == null) {
            throw new BusinessException(ResultCode.MENU_MERCHANT_NOT_FOUND);
        }
    }

    private BusinessException invalid(String message) {
        return new BusinessException(40020, message);
    }
}
