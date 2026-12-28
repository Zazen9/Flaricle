#include "CacheControlParser.h"
#include "gtest/gtest.h"

using namespace mozilla;
using namespace mozilla::net;

TEST(TestCacheControlParser, NegativeMaxAge)
{
  CacheControlParser cc(
      "no-store,no-cache,max-age=-3600,max-stale=7,private"_ns);
  ASSERT_TRUE(cc.NoStore());
  ASSERT_TRUE(cc.NoCache());
  uint32_t max_age{2};
  ASSERT_FALSE(cc.MaxAge(&max_age));
  ASSERT_EQ(max_age, 0U);
  uint32_t max_stale;
  ASSERT_TRUE(cc.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, 7U);
  ASSERT_TRUE(cc.Private());
}

TEST(TestCacheControlParser, EmptyMaxAge)
{
  CacheControlParser cc("no-store,no-cache,max-age,max-stale=77,private"_ns);
  ASSERT_TRUE(cc.NoStore());
  ASSERT_TRUE(cc.NoCache());
  uint32_t max_age{5};
  ASSERT_FALSE(cc.MaxAge(&max_age));
  ASSERT_EQ(max_age, 0U);
  uint32_t max_stale;
  ASSERT_TRUE(cc.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, 77U);
  ASSERT_TRUE(cc.Private());
}

TEST(TestCacheControlParser, NegaTiveMaxStale)
{
  CacheControlParser cc(
      "no-store,no-cache,max-age=3600,max-stale=-222,private"_ns);
  ASSERT_TRUE(cc.NoStore());
  ASSERT_TRUE(cc.NoCache());
  uint32_t max_age;
  ASSERT_TRUE(cc.MaxAge(&max_age));
  ASSERT_EQ(max_age, 3600U);
  uint32_t max_stale;
  ASSERT_TRUE(cc.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, UINT32_MAX);
  ASSERT_TRUE(cc.Private());
}

TEST(TestCacheControlParser, EmptyMaxStale)
{
  CacheControlParser cc("no-store,no-cache,max-age=3600,max-stale,private"_ns);
  ASSERT_TRUE(cc.NoStore());
  ASSERT_TRUE(cc.NoCache());
  uint32_t max_age;
  ASSERT_TRUE(cc.MaxAge(&max_age));
  ASSERT_EQ(max_age, 3600U);
  uint32_t max_stale;
  ASSERT_TRUE(cc.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, UINT32_MAX);
  ASSERT_TRUE(cc.Private());
}
// cache control parser case-insensitive`
TEST(TestCacheControlParser, CaseInsensitive)
{
  CacheControlParser cc(
      "No-Store,No-Cache,Max-Age=3600,Max-Stale=7,Private,Min-Fresh=1,Stale-while-revalidate=3"_ns);
  ASSERT_TRUE(cc.NoStore());
  ASSERT_TRUE(cc.NoCache());
  uint32_t max_age;
  ASSERT_TRUE(cc.MaxAge(&max_age));
  ASSERT_EQ(max_age, 3600U);
  uint32_t max_stale;
  ASSERT_TRUE(cc.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, 7U);
  ASSERT_TRUE(cc.Private());
  uint32_t min_fresh;
  ASSERT_TRUE(cc.MinFresh(&min_fresh));
  ASSERT_EQ(min_fresh, 1U);
  uint32_t stale_while_revalidate;
  ASSERT_TRUE(cc.StaleWhileRevalidate(&stale_while_revalidate));
  ASSERT_EQ(stale_while_revalidate, 3U);

  // Test case-insensitive capitalization
  CacheControlParser cc2(
      "NO-STORE,NO-CACHE,MAX-AGE=2600,MAX-STALE=12,PUBLIC,MIN-FRESH=3,STALE-WHILE-REVALIDATE=8"_ns);
  ASSERT_TRUE(cc2.NoStore());
  ASSERT_TRUE(cc2.NoCache());
  ASSERT_TRUE(cc2.MaxAge(&max_age));
  ASSERT_EQ(max_age, 2600U);
  ASSERT_TRUE(cc2.MaxStale(&max_stale));
  ASSERT_EQ(max_stale, 12u);
  ASSERT_TRUE(cc2.Public());
  ASSERT_TRUE(cc2.MinFresh(&min_fresh));
  ASSERT_EQ(min_fresh, 3U);
  ASSERT_TRUE(cc2.StaleWhileRevalidate(&stale_while_revalidate));
  ASSERT_EQ(stale_while_revalidate, 8U);
}

TEST(TestCacheControlParser, NoCacheAfterNoStore)
{
  CacheControlParser cc("no-store, no-cache"_ns);
  ASSERT_TRUE(cc.NoCache());
  ASSERT_TRUE(cc.NoStore());
}

TEST(TestCacheControlParser, DuplicateAndOverflowSeconds)
{
  CacheControlParser cc("max-age=8,max-age=4294967296,max-stale=4294967296,"
                        "min-fresh=4294967295,stale-while-revalidate=0"_ns);
  uint32_t seconds = 99;
  EXPECT_FALSE(cc.MaxAge(&seconds));
  EXPECT_EQ(seconds, 0u);
  EXPECT_TRUE(cc.MaxStale(&seconds));
  EXPECT_EQ(seconds, UINT32_MAX);
  EXPECT_TRUE(cc.MinFresh(&seconds));
  EXPECT_EQ(seconds, UINT32_MAX);
  EXPECT_TRUE(cc.StaleWhileRevalidate(&seconds));
  EXPECT_EQ(seconds, 0u);
}

TEST(TestCacheControlParser, QuotedDirectiveLists)
{
  CacheControlParser cc("extension=\"public,max-age=1\", no-cache=\"a,b\","
                        "\tMaX-AgE = 0007, immutable"_ns);
  uint32_t seconds;
  EXPECT_FALSE(cc.Public());
  EXPECT_TRUE(cc.NoCache());
  EXPECT_TRUE(cc.MaxAge(&seconds));
  EXPECT_EQ(seconds, 7u);
  EXPECT_TRUE(cc.Immutable());

  CacheControlParser incomplete("no-store, unknown=\"x, public"_ns);
  EXPECT_TRUE(incomplete.NoStore());
  EXPECT_FALSE(incomplete.Public());
}

TEST(TestCacheControlParser, StopAfterMalformedSeparator)
{
  CacheControlParser cc("private, min-fresh=3x, no-cache"_ns);
  uint32_t seconds;
  EXPECT_TRUE(cc.Private());
  EXPECT_TRUE(cc.MinFresh(&seconds));
  EXPECT_EQ(seconds, 3u);
  EXPECT_FALSE(cc.NoCache());
}

TEST(TestCacheControlParser, RequestDisposition)
{
  CacheControlParser request("max-stale=2, max-age=0"_ns);
  EXPECT_EQ(CacheDisposition::Reuse, request.RequestDisposition(12, 10, 5, 5));
  EXPECT_EQ(CacheDisposition::Validate,
            request.RequestDisposition(13, 10, 5, 5));

  CacheControlParser unspecified(""_ns);
  EXPECT_EQ(CacheDisposition::Reuse,
            unspecified.RequestDisposition(0, 0, 4, 5));
  EXPECT_EQ(CacheDisposition::InspectExpired,
            unspecified.RequestDisposition(0, 0, 5, 5));
}
