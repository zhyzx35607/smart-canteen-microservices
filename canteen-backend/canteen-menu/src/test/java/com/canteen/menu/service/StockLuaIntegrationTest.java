package com.canteen.menu.service;

import org.junit.jupiter.api.Test;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

@Testcontainers
class StockLuaIntegrationTest {
    @Container
    static final GenericContainer<?> redis = new GenericContainer<>(
            "public.ecr.aws/docker/library/redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe")
            .withExposedPorts(6379);

    @Test
    void rejectsEntireReservationIfAnyDishIsShort() throws Exception {
        assertEquals("0", eval("reserve-stock.lua", "3", "bundle", "dish:a", "dish:b", "1", "2", "2", "1"));
        assertEquals("0", command("EXISTS", "bundle", "dish:a", "dish:b"));
    }

    @Test
    void concurrentReservationsCannotOverdrawAndRollbackIsIdempotent() throws Exception {
        var workers = Executors.newFixedThreadPool(8);
        try {
            var attempts = IntStream.range(0, 8)
                    .mapToObj(order -> workers.submit(() -> eval("reserve-stock.lua", "2",
                            "sale:" + order, "dish:sale", "1", "1")))
                    .toList();
            var outcomes = new ArrayList<String>();
            for (var attempt : attempts) {
                outcomes.add(attempt.get());
            }
            assertEquals(1, outcomes.stream().filter("1"::equals).count());
            assertEquals(7, outcomes.stream().filter("0"::equals).count());
            String winner = "sale:" + outcomes.indexOf("1");
            assertEquals("0", command("GET", "dish:sale"));
            assertEquals("2", eval("reserve-stock.lua", "2", winner, "dish:sale", "1", "1"));
            assertEquals("1", eval("restore-stock.lua", "2", winner, "dish:sale", "1", "0"));
            assertEquals("2", eval("restore-stock.lua", "2", winner, "dish:sale", "1", "0"));
            assertEquals("1", command("GET", "dish:sale"));
            assertEquals("0", eval("reserve-stock.lua", "2", winner, "dish:sale", "1", "1"));
        } finally {
            workers.shutdownNow();
        }
    }

    private static String eval(String scriptFile, String... args) throws Exception {
        try (var script = StockLuaIntegrationTest.class.getResourceAsStream("/lua/" + scriptFile)) {
            assertNotNull(script);
            var command = new ArrayList<>(List.of("EVAL", new String(script.readAllBytes(), StandardCharsets.UTF_8)));
            command.addAll(Arrays.asList(args));
            return command(command.toArray(String[]::new));
        }
    }

    private static String command(String... args) throws IOException, InterruptedException {
        var command = new ArrayList<>(List.of("redis-cli", "--raw"));
        command.addAll(Arrays.asList(args));
        var result = redis.execInContainer(command.toArray(String[]::new));
        assertEquals(0, result.getExitCode(), result.getStderr());
        return result.getStdout().strip();
    }
}
